// Function execution handler for aichat module

import 藍 from '@/ai.js';
import { bindThis } from '@/decorators.js';
import { AVAILABLE_FUNCTIONS } from './functions.js';

export type FunctionCall = {
	name: string;
	id?: string;
	arguments: Record<string, any>;
};

export default class FunctionExecutor {
	private ai: 藍;

	constructor(ai: 藍) {
		this.ai = ai;
	}

	@bindThis
	public async execute(functionCall: FunctionCall): Promise<string> {
		this.log(`Executing function: ${functionCall.name}`);

		try {
			switch (functionCall.name) {
				case 'users_notes':
					return await this.executeUsersNotes(functionCall.arguments);
				case 'notes_local_timeline':
					return await this.executeNotesLocalTimeline(functionCall.arguments);
				case 'users_search':
					return await this.executeUsersSearch(functionCall.arguments);
				case 'notes_search':
					return await this.executeNotesSearch(functionCall.arguments);
				case 'channels_search':
					return await this.executeChannelsSearch(functionCall.arguments);
				case 'channels_timeline':
					return await this.executeChannelsTimeline(functionCall.arguments);
				case 'notes_conversation':
					return await this.executeNotesConversation(functionCall.arguments);
				case 'notes_children':
					return await this.executeNotesChildren(functionCall.arguments);
				default:
					return JSON.stringify({ error: `Unknown function: ${functionCall.name}` });
			}
		} catch (err: unknown) {
			const errorMsg = err instanceof Error ? err.message : String(err);
			this.log(`Function execution error: ${errorMsg}`);
			return JSON.stringify({ error: errorMsg });
		}
	}

	@bindThis
	private async executeUsersNotes(args: Record<string, any>): Promise<string> {
		this.log(`Fetching notes for userId: ${args.userId}`);

		const params: Record<string, any> = {
			userId: args.userId,
			limit: args.limit ?? 10,
		};

		// オプショナルパラメータを追加
		if (args.sinceDate !== undefined) {
			params.sinceDate = args.sinceDate;
		}
		if (args.sinceId !== undefined) {
			params.sinceId = args.sinceId;
		}
		if (args.untilDate !== undefined) {
			params.untilDate = args.untilDate;
		}
		if (args.untilId !== undefined) {
			params.untilId = args.untilId;
		}
		if (args.withChannelNotes !== undefined) {
			params.withChannelNotes = args.withChannelNotes;
		}
		if (args.withFiles !== undefined) {
			params.withFiles = args.withFiles;
		}
		if (args.withRenotes !== undefined) {
			params.withRenotes = args.withRenotes;
		}
		if (args.withReplies !== undefined) {
			params.withReplies = args.withReplies;
		}

		try {
			const result = await this.ai.api('users/notes', params);
			// レスポンスフィルタリング
			const filtered = this.filterResponse('users_notes', result);
			return JSON.stringify(filtered);
		} catch (err: unknown) {
			const errorMsg = err instanceof Error ? err.message : String(err);
			this.log(`API error: ${errorMsg}`);
			throw new Error(`Failed to fetch user notes: ${errorMsg}`);
		}
	}

	@bindThis
	private async executeNotesLocalTimeline(args: Record<string, any>): Promise<string> {
		this.log(`Fetching local timeline`);

		const params: Record<string, any> = {
			limit: args.limit ?? 10,
		};

		// オプショナルパラメータを追加
		if (args.sinceDate !== undefined) {
			params.sinceDate = args.sinceDate;
		}
		if (args.sinceId !== undefined) {
			params.sinceId = args.sinceId;
		}
		if (args.untilDate !== undefined) {
			params.untilDate = args.untilDate;
		}
		if (args.untilId !== undefined) {
			params.untilId = args.untilId;
		}
		if (args.withFiles !== undefined) {
			params.withFiles = args.withFiles;
		}
		if (args.withRenotes !== undefined) {
			params.withRenotes = args.withRenotes;
		}
		if (args.withReplies !== undefined) {
			params.withReplies = args.withReplies;
		}

		try {
			const result = await this.ai.api('notes/local-timeline', params);
			// レスポンスフィルタリング
			const filtered = this.filterResponse('notes_local_timeline', result);
			return JSON.stringify(filtered);
		} catch (err: unknown) {
			const errorMsg = err instanceof Error ? err.message : String(err);
			this.log(`API error: ${errorMsg}`);
			throw new Error(`Failed to fetch local timeline: ${errorMsg}`);
		}
	}

	@bindThis
	private async executeUsersSearch(args: Record<string, any>): Promise<string> {
		const params = this.pickParams(args, ['offset', 'origin', 'detail']);
		params.query = this.requireStringArg(args, 'query');
		params.limit = this.getLimit(args.limit);
		params.offset = this.getOffset(args.offset);
		params.origin = params.origin ?? 'combined';
		params.detail = params.detail ?? true;
		return this.executeReadFunction('users_search', 'users/search', params);
	}

	@bindThis
	private async executeNotesSearch(args: Record<string, any>): Promise<string> {
		const params = this.pickParams(args, [
			'rangeStartAt', 'rangeEndAt', 'sinceId', 'untilId', 'sinceDate', 'untilDate',
			'host', 'userId', 'channelId',
		]);
		params.query = this.requireStringArg(args, 'query');
		params.limit = this.getLimit(args.limit);
		params.offset = this.getOffset(args.offset);
		return this.executeReadFunction('notes_search', 'notes/search', params);
	}

	@bindThis
	private async executeChannelsSearch(args: Record<string, any>): Promise<string> {
		const params = this.pickParams(args, ['type']);
		params.query = this.requireStringArg(args, 'query');
		params.limit = this.getLimit(args.limit);
		params.type = params.type ?? 'nameAndDescription';
		return this.executeReadFunction('channels_search', 'channels/search', params);
	}

	@bindThis
	private async executeChannelsTimeline(args: Record<string, any>): Promise<string> {
		const params = this.pickParams(args, ['sinceId', 'untilId', 'sinceDate', 'untilDate', 'allowPartial']);
		params.channelId = this.requireStringArg(args, 'channelId');
		params.limit = this.getLimit(args.limit);
		return this.executeReadFunction('channels_timeline', 'channels/timeline', params);
	}

	@bindThis
	private async executeNotesConversation(args: Record<string, any>): Promise<string> {
		const params: Record<string, any> = {};
		params.noteId = this.requireStringArg(args, 'noteId');
		params.limit = this.getLimit(args.limit);
		params.offset = this.getOffset(args.offset);
		return this.executeReadFunction('notes_conversation', 'notes/conversation', params);
	}

	@bindThis
	private async executeNotesChildren(args: Record<string, any>): Promise<string> {
		const params = this.pickParams(args, ['sinceId', 'untilId', 'sinceDate', 'untilDate']);
		params.noteId = this.requireStringArg(args, 'noteId');
		params.limit = this.getLimit(args.limit);
		return this.executeReadFunction('notes_children', 'notes/children', params);
	}

	@bindThis
	private async executeReadFunction(
		functionName: string,
		endpoint: string,
		params: Record<string, any>
	): Promise<string> {
		const result = await this.ai.api(endpoint, params);
		return JSON.stringify(this.filterResponse(functionName, result));
	}

	@bindThis
	private pickParams(args: Record<string, any>, keys: string[]): Record<string, any> {
		const params: Record<string, any> = {};
		for (const key of keys) {
			if (args[key] !== undefined) {
				params[key] = args[key];
			}
		}
		return params;
	}

	@bindThis
	private requireStringArg(args: Record<string, any>, key: string): string {
		const value = args[key];
		if (typeof value !== 'string' || value.trim().length === 0) {
			throw new Error(`Function argument "${key}" must be a non-empty string.`);
		}
		return value.trim();
	}

	@bindThis
	private getLimit(value: any): number {
		const limit = value ?? 10;
		if (!Number.isInteger(limit)) {
			throw new Error('Function argument "limit" must be an integer.');
		}
		return Math.min(20, Math.max(1, limit));
	}

	@bindThis
	private getOffset(value: any): number {
		const offset = value ?? 0;
		if (!Number.isInteger(offset) || offset < 0) {
			throw new Error('Function argument "offset" must be a non-negative integer.');
		}
		return offset;
	}

	@bindThis
	private filterResponse(functionName: string, response: any): any {
		// 関数スキーマから responseFields を取得
		const functionSchema = AVAILABLE_FUNCTIONS.find(f => f.name === functionName);
		if (!functionSchema || !functionSchema.responseFields) {
			return response;
		}

		const responseFields = functionSchema.responseFields;

		// ネストされたフィールドを抽出するヘルパー関数
		const getNestedValue = (obj: any, path: string): any => {
			const keys = path.split('.');
			let value = obj;
			for (const key of keys) {
				if (value != null && typeof value === 'object' && key in value) {
					value = value[key];
				} else {
					return undefined;
				}
			}
			return value;
		};

		// レスポンスが配列の場合、各要素からフィールドを抽出
		if (Array.isArray(response)) {
			return response.map(item => {
				const filtered: Record<string, any> = {};
				for (const field of responseFields) {
					const value = getNestedValue(item, field);
					if (value !== undefined) {
						// ネストされたフィールドの場合、キーパスの最後の部分をキーとして使用
						const key = field.includes('.') ? field.split('.').pop()! : field;
						filtered[key] = value;
					}
				}
				return filtered;
			});
		}

		// レスポンスがオブジェクトの場合、フィールドを抽出
		if (typeof response === 'object' && response !== null) {
			const filtered: Record<string, any> = {};
			for (const field of responseFields) {
				const value = getNestedValue(response, field);
				if (value !== undefined) {
					const key = field.includes('.') ? field.split('.').pop()! : field;
					filtered[key] = value;
				}
			}
			return filtered;
		}

		return response;
	}

	@bindThis
	private log(msg: string) {
		this.ai.log(`[FunctionExecutor]: ${msg}`);
	}
}
