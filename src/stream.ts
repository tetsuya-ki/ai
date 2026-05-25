import { bindThis } from '@/decorators.js';
import { EventEmitter } from 'events';
import WebSocket from 'ws';
import _ReconnectingWebsocket from 'reconnecting-websocket';
import config from './config.js';

import chalk from 'chalk';
import log from '@/utils/log.js';

const ReconnectingWebsocket = _ReconnectingWebsocket as unknown as typeof _ReconnectingWebsocket['default'];

/**
 * Misskey stream connection
 */
export default class Stream extends EventEmitter {
	private stream: any;
	private state: string;
	private buffer: any[];
	private sharedConnectionPools: Pool[] = [];
	private sharedConnections: SharedConnection[] = [];
	private nonSharedConnections: NonSharedConnection[] = [];
	public sentTime: Date | undefined;

	constructor() {
		super();

		this.state = 'initializing';
		this.buffer = [];

		this.stream = new ReconnectingWebsocket(`${config.wsUrl}/streaming?i=${config.i}`, [], {
			WebSocket: WebSocket
		});
		this.stream.addEventListener('open', this.onOpen);
		this.stream.addEventListener('close', this.onClose);
		this.stream.addEventListener('message', this.onMessage);
	}

	@bindThis
	public log(msg: string) {
		log(`[${chalk.magenta('Stream')}]: ${msg}`);
	}

	@bindThis
	public useSharedConnection(channel: string): SharedConnection {
		let pool = this.sharedConnectionPools.find(p => p.channel === channel);

		if (pool == null) {
			log(`useSharedConnection: creating new pool for channel ${channel}`);
			pool = new Pool(this, channel);
			this.sharedConnectionPools.push(pool);
		}
		if (this.listenerCount('main') === 0) {
			log(`useSharedConnection: no listeners for 'main', connecting to channel ${channel}`);
			const connection = new SharedConnection(this, channel, pool);
			this.sharedConnections.push(connection);
			return connection;
		} else {
			// すでに接続済みのチャンネルがある場合は
			// そのチャンネルの接続を再利用する
			log(`useSharedConnection: checking existing connections for channel ${channel}`);
			const connection = this.sharedConnections.find(c => c.channel === channel);
			if (connection) {
				return connection;
			} else {
				log(`useSharedConnection: no existing connection found, creating new connection for channel ${channel}`);
				const connection = new SharedConnection(this, channel, pool);
				this.sharedConnections.push(connection);
				return connection;
			}
		}
	}

	@bindThis
	public removeSharedConnection(connection: SharedConnection) {
		log(`removeSharedConnection: removing connection for channel ${connection.channel}`);
		this.sharedConnections = this.sharedConnections.filter(c => c !== connection);
	}

	@bindThis
	public connectToChannel(channel: string, params?: any): NonSharedConnection {
		log(`connectToChannel: connecting to non-shared channel ${channel}`);
		const connection = new NonSharedConnection(this, channel, params);
		this.nonSharedConnections.push(connection);
		return connection;
	}

	@bindThis
	public disconnectToChannel(connection: NonSharedConnection) {
		log(`disconnectToChannel: disconnecting from non-shared channel ${connection.channel}`);
		this.nonSharedConnections = this.nonSharedConnections.filter(c => c !== connection);
	}

	/**
	 * Callback of when open connection
	 */
	@bindThis
	private onOpen() {
		log(`onOpen`);
		const isReconnect = this.state == 'reconnecting';

		this.state = 'connected';
		this.emit('_connected_');

		// バッファーを処理
		const _buffer = [...this.buffer]; // Shallow copy
		this.buffer = []; // Clear buffer
		for (const data of _buffer) {
			this.send(data); // Resend each buffered messages
		}

		// チャンネル再接続
		if (isReconnect) {
			log(`onOpen: Reconnected, resending connect messages for shared connections and non-shared connections`);
			this.sharedConnectionPools.forEach(p => {
				p.connect();
			});
			this.nonSharedConnections.forEach(c => {
				c.connect();
			});
		}
	}

	/**
	 * Callback of when close connection
	 */
	@bindThis
	private onClose() {
		log(`onClose`);
		this.state = 'reconnecting';
		this.emit('_disconnected_');
	}

	/**
	 * Callback of when received a message from connection
	 */
	@bindThis
	private onMessage(message) {
		this.sentTime = new Date();
		const { type, body } = JSON.parse(message.data);
		this.log(`onMessage: ${body?.body?.id}`);

		if (type == 'channel') {
			const id = body.id;

			let connections: (Connection | undefined)[];

			connections = this.sharedConnections.filter(c => c.id === id);

			if (connections.length === 0) {
				connections = [this.nonSharedConnections.find(c => c.id === id)];
			}

			for (const c of connections.filter(c => c != null)) {
				c!.emit(body.type, body.body);
				c!.emit('*', { type: body.type, body: body.body });
			}
		} else {
			this.emit(type, body);
			this.emit('*', { type, body });
		}
	}

	/**
	 * Send a message to connection
	 */
	@bindThis
	public send(typeOrPayload, payload?) {
		this.log(`send`);
		this.sentTime = new Date();
		const data = payload === undefined ? typeOrPayload : {
			type: typeOrPayload,
			body: payload
		};

		// まだ接続が確立されていなかったらバッファリングして次に接続した時に送信する
		if (this.state != 'connected') {
			this.buffer.push(data);
			return;
		}

		this.stream.send(JSON.stringify(data));
	}

	/**
	 * Close this connection
	 */
	@bindThis
	public close() {
		this.log(`close`);
		this.stream.removeEventListener('open', this.onOpen);
		this.stream.removeEventListener('message', this.onMessage);
	}
}

class Pool {
	public channel: string;
	public id: string;
	protected stream: Stream;
	private users = 0;
	private disposeTimerId: any;
	private isConnected = false;

	constructor(stream: Stream, channel: string) {
		this.channel = channel;
		this.stream = stream;

		this.id = Math.random().toString();
	}

	@bindThis
	public inc() {
		if (this.users === 0 && !this.isConnected) {
			log(`inc: connecting to channel ${this.channel} with id ${this.id}`);
			this.connect();
		}

		this.users++;
		log(`inc: ${this.users}`);

		// タイマー解除
		if (this.disposeTimerId) {
			clearTimeout(this.disposeTimerId);
			this.disposeTimerId = null;
		}
	}

	@bindThis
	public dec() {
		this.users--;
		log(`dec: ${this.users}`);

		// そのコネクションの利用者が誰もいなくなったら
		if (this.users === 0) {
			// また直ぐに再利用される可能性があるので、一定時間待ち、
			// 新たな利用者が現れなければコネクションを切断する
			this.disposeTimerId = setTimeout(() => {
				this.disconnect();
			}, 3000);
		}
	}

	@bindThis
	public connect() {
		// log(`connect`);
		this.isConnected = true;
		this.stream.send('connect', {
			channel: this.channel,
			id: this.id
		});
	}

	@bindThis
	private disconnect() {
		// log(`disconnect`);
		this.isConnected = false;
		this.disposeTimerId = null;
		this.stream.send('disconnect', { id: this.id });
	}
}

abstract class Connection extends EventEmitter {
	public channel: string;
	protected stream: Stream;
	public abstract id: string;

	constructor(stream: Stream, channel: string) {
		super();

		this.stream = stream;
		this.channel = channel;
	}

	@bindThis
	public send(id: string, typeOrPayload, payload?) {
		this.stream.sentTime = new Date();
		const type = payload === undefined ? typeOrPayload.type : typeOrPayload;
		const body = payload === undefined ? typeOrPayload.body : payload;

		this.stream.send('ch', {
			id: id,
			type: type,
			body: body
		});
	}

	public abstract dispose(): void;
}

class SharedConnection extends Connection {
	private pool: Pool;

	public get id(): string {
		return this.pool.id;
	}

	constructor(stream: Stream, channel: string, pool: Pool) {
		super(stream, channel);

		this.pool = pool;
		this.pool.inc();
	}

	@bindThis
	public send(typeOrPayload, payload?) {
		super.send(this.pool.id, typeOrPayload, payload);
	}

	@bindThis
	public dispose() {
		log(`SharedConnection_dispose`);
		this.pool.dec();
		this.removeAllListeners();
		this.stream.removeSharedConnection(this);
	}
}

class NonSharedConnection extends Connection {
	public id: string;
	protected params: any;

	constructor(stream: Stream, channel: string, params?: any) {
		super(stream, channel);

		this.params = params;
		this.id = Math.random().toString();

		this.connect();
	}

	@bindThis
	public connect() {
		this.stream.send('connect', {
			channel: this.channel,
			id: this.id,
			params: this.params
		});
	}

	@bindThis
	public send(typeOrPayload, payload?) {
		super.send(this.id, typeOrPayload, payload);
	}

	@bindThis
	public dispose() {
		log(`NonSharedConnection_dispose`);
		this.removeAllListeners();
		this.stream.send('disconnect', { id: this.id });
		this.stream.disconnectToChannel(this);
	}
}
