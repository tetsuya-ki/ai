import { bindThis } from '@/decorators.js';
import Module from '@/module.js';
import serifs from '@/serifs.js';
import Message from '@/message.js';
import config from '@/config.js';
import Friend from '@/friend.js';
import urlToBase64 from '@/utils/url2base64.js';
import urlToJson from '@/utils/url2json.js';
import got, { HTTPError } from 'got';
import loki from 'lokijs';
import FunctionExecutor, { FunctionCall } from './function-executor.js';
import { getGeminiFunctionSchema, getOpenAIFunctionSchema } from './functions.js';

type AiChat = {
	question: string;
	prompt: string;
	api: string;
	key: string;
	fromMention: boolean;
	friendName?: string;
	grounding?: boolean;
	history?: { role: string; content?: string; parts?: GeminiParts }[];
	userId?: string;
};
type base64File = {
	type: string;
	base64: string;
	url?: string;
};
type GeminiParts = {
	inlineData?: {
		mimeType: string;
		data: string;
	};
	fileData?: {
		mimeType?: string;
		fileUri: string;
	};
	text?: string;
}[];
type GeminiSystemInstruction = {
	role: string;
	parts: [{text: string}]
};
type GeminiContents = {
	role: string;
	parts: GeminiParts;
};
type GeminiOptions = {
	contents?: GeminiContents[],
	systemInstruction?: GeminiSystemInstruction,
	tools?: any[]
};

type CallGeminiOptions  = {
	url: string,
	searchParams: {
		key: string,
	},
	json: GeminiOptions,
	userId?: string,
};

type PLaMoToolCall = {
	id: string;
	type: 'function';
	function: {
		name: string;
		arguments: string;
	};
};
type PLaMoMessage = {
	role: 'system' | 'user' | 'assistant' | 'tool';
	content: string | null;
	tool_calls?: PLaMoToolCall[];
	tool_call_id?: string;
};
type PLaMoResponse = {
	choices?: {
		message?: {
			content?: string | null;
			tool_calls?: PLaMoToolCall[];
		};
	}[];
};

type GeminiCoreResponse = {
	text: string;
	parts: GeminiParts;
};

type AiChatHist = {
	postId: string;
	createdAt: number;
	type: string;
	fromMention: boolean;
	api?: string;
	grounding?: boolean;
	history?: {
		role: string;
		content?: string;
		parts?: GeminiParts;
	}[];
};

type UrlPreview = {
	title: string;
	icon: string;
	description: string;
	thumbnail: string;
	player: {
		url: string
		width: number;
		height: number;
		allow: []
	}
	sitename: string;
	sensitive: boolean;
	activityPub: string;
	url: string;
};

const KIGO = '&';
const TYPE_GEMINI = 'gemini';
const GEMINI_PRO = 'gemini-pro';
const GEMINI_FLASH = 'gemini-flash';
const TYPE_PLAMO = 'plamo';
const GROUNDING_TARGET = 'ggg';
const YOUTUBE_SITE_URL = 'https://www.youtube.com/';
const YOUTUBE_SHORT_URL = 'https://youtu.be/';

const GEMINI_PREFIX = 'https://generativelanguage.googleapis.com/v1beta/models/'
const GEMINI_25_FLASH_MODEL = 'gemini-2.5-flash';
const GEMINI_35_FLASH_MODEL = 'gemini-3.5-flash';
const GEMINI_FLASH_LATEST_MODEL = 'gemini-flash-latest';
const GEMINI_25_PRO_MODEL = 'gemini-2.5-pro';
const GEMINI_20_FLASH_PREVIEW_IMAGE_MODEL = 'gemini-2.0-flash-preview-image-generation';
const GEMINI_SUFFIX = ':generateContent';
const GEMINI_25_FLASH_API = `${GEMINI_PREFIX}${GEMINI_25_FLASH_MODEL}${GEMINI_SUFFIX}`;
const GEMINI_35_FLASH_API = `${GEMINI_PREFIX}${GEMINI_35_FLASH_MODEL}${GEMINI_SUFFIX}`;
const GEMINI_FLASH_LATEST_API = `${GEMINI_PREFIX}${GEMINI_FLASH_LATEST_MODEL}${GEMINI_SUFFIX}`;
const GEMINI_25_PRO_API = `${GEMINI_PREFIX}${GEMINI_25_PRO_MODEL}${GEMINI_SUFFIX}`;
const GEMINI_20_FLASH_PREVIEW_IMAGE_API = `${GEMINI_PREFIX}${GEMINI_20_FLASH_PREVIEW_IMAGE_MODEL}${GEMINI_SUFFIX}`;

const PLAMO_API = 'https://api.platform.preferredai.jp/v1/chat/completions';
const PLAMO_MODEL = 'plamo-3.1-prime';
const SARASHINA_API = 'https://api.sarashina.ai/v1/chat/completions';
const SARASHINA_MODEL = 'sarashina3.2-mini-thinking';
const TYPE_SARASHINA = 'sarashina';

const RANDOMTALK_DEFAULT_PROBABILITY = 0.02;// デフォルトのrandomTalk確率
const TIMEOUT_TIME = 1000 * 60 * 60 * 0.5;// aichatの返信を監視する時間
const RANDOMTALK_DEFAULT_INTERVAL = 1000 * 60 * 60 * 12;// デフォルトのrandomTalk間隔
const MEMORY_MAX: number = 10; //個人ごとの記憶の最大件数
const SENSITIVE_LIMIT: number = 3; // センシティブメッセージの許容回数
const SENSITIVE_CHECK_TIMING:number = 3; // センシティブメッセージのAIによるチェックタイミング(短くすると、AIの負荷が高くなるので注意)

export default class extends Module {
	public readonly name = 'aichat';
	private aichatHist: loki.Collection<AiChatHist>|undefined;
	private aichatMemory: loki.Collection<{ userId: string; memory: string[] }> | undefined; // ユーザーごとの記憶
	private aichatSensitive: loki.Collection<{ userId: string; count: number }> | undefined; // ユーザーごとのセンシティブメッセージ数
	private randomTalkProbability: number = RANDOMTALK_DEFAULT_PROBABILITY;
	private randomTalkIntervalMinutes: number = RANDOMTALK_DEFAULT_INTERVAL;
	private aichatSensitiveWords: string[] = []; // センシティブワードのリスト
	private timing: number = 0;//センシティブワードのチェックするタイミングを管理する変数(全体で共通)
	private functionExecutor: FunctionExecutor | undefined;

	@bindThis
	private getDefaultApiType(): string {
		const configured = config.aichatDefaultApi?.trim().toLowerCase();
		if (configured === TYPE_GEMINI && config.geminiProApiKey) return TYPE_GEMINI;
		if (configured === TYPE_PLAMO && config.pLaMoApiKey) return TYPE_PLAMO;
		if (configured === TYPE_SARASHINA && config.sarashinaApiKey) return TYPE_SARASHINA;
		if (config.geminiProApiKey) return TYPE_GEMINI;
		if (config.pLaMoApiKey) return TYPE_PLAMO;
		if (config.sarashinaApiKey) return TYPE_SARASHINA;
		return configured === TYPE_PLAMO
			? TYPE_PLAMO
			: configured === TYPE_SARASHINA
				? TYPE_SARASHINA
				: TYPE_GEMINI;
	}

	@bindThis
	public install() {
		this.aichatHist = this.ai.getCollection('aichatHist', {
			indices: ['postId']
		});
		// 記憶コレクションを追加
		this.aichatMemory = this.ai.getCollection('aichatMemory', {
			indices: ['userId']
		});
		// センシティブコレクションを追加
		this.aichatSensitive = this.ai.getCollection('aichatSensitive', {
			indices: ['userId']
		});

		// Function Executorを初期化
		this.functionExecutor = new FunctionExecutor(this.ai);

		// 確率は設定されていればそちらを採用(設定がなければデフォルトを採用)
		if (config.aichatRandomTalkProbability != undefined && !Number.isNaN(Number.parseFloat(config.aichatRandomTalkProbability))) {
			this.randomTalkProbability = Number.parseFloat(config.aichatRandomTalkProbability);
		}
		// ランダムトーク間隔(分)は設定されていればそちらを採用(設定がなければデフォルトを採用)
		if (config.aichatRandomTalkIntervalMinutes != undefined && !Number.isNaN(Number.parseInt(config.aichatRandomTalkIntervalMinutes))) {
			this.randomTalkIntervalMinutes = 1000 * 60 * Number.parseInt(config.aichatRandomTalkIntervalMinutes);
		}
		this.log('aichatRandomTalkEnabled:' + config.aichatRandomTalkEnabled);
		this.log('randomTalkProbability:' + this.randomTalkProbability);
		this.log('randomTalkIntervalMinutes:' + (this.randomTalkIntervalMinutes / (60 * 1000)));
		this.log('aichatGroundingWithGoogleSearchAlwaysEnabled:' + config.aichatGroundingWithGoogleSearchAlwaysEnabled);
		this.log('aichatDefaultApi:' + this.getDefaultApiType());
		// センシティブワードの設定
		if (config.aichatSensitiveWords) {
			this.aichatSensitiveWords = config.aichatSensitiveWords
				.split(',')
				.map(keyword => keyword.trim())
				.filter(keyword => keyword.length > 0);
		}

		// 定期的にデータを取得しaichatRandomTalkを行う
		if (config.aichatRandomTalkEnabled) {
			setInterval(this.aichatRandomTalk, this.randomTalkIntervalMinutes);
		}

		return {
			mentionHook: this.mentionHook,
			contextHook: this.contextHook,
			timeoutCallback: this.timeoutCallback,
		};
	}

	@bindThis
	private async genTextByGemini(aiChat: AiChat, files:base64File[], isMemory: boolean = false, isCheck: boolean = false): Promise<GeminiCoreResponse> {
		this.log('Generate Text By Gemini...');
		let parts: GeminiParts = [];
		const now = new Date().toLocaleString('ja-JP', {
			timeZone: 'Asia/Tokyo',
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit'
		});
		// 設定のプロンプトに加え、Misskeyの注意事項やMFM記法について説明
		let systemInstructionText = '';
		let youtubeUrl:string = '';
		if (!isMemory && !isCheck) {
			systemInstructionText = aiChat.prompt + 'ただし、リスト記法はMisskeyが対応しておらず、パーサーが壊れるため使用禁止です。列挙する場合は「・」を使ってください。さらにMisskeyではMFM記法を使うため、次のルールを守ってください。引用は行頭に>、フォント変更は$[font.serif テキスト]:明朝体、$[font.monospace テキスト]:等幅フォント、$[font.cursive テキスト]:英数字のみ筆記体、$[font.fantasy テキスト]:英数字のみファンタジー体が使えます。文字色変更は$[fg.color=f00 テキスト]、背景色変更は$[bg.color=0f0 テキスト]、文字拡大は$[x2 テキスト]、コード表現はバッククオートで囲って`コード`とします。$[...]形式はコマンド、スペース、本文の順に必ず書き、コード表現以外のMFM記法は自由に組み合わせ可能です(その場合は入れ子になります)。bg.colorによる背景色変更はできるだけ使わず、使う場合は明るい色を選び、fg.coloによる文字色変更は人間が読みやすい中間色（暗すぎず明るすぎない色）を選んでください。装飾は使うべきところにだけ使ってください（識別のためなど）。';
			// LLMは現在時刻を把握していないため、時刻情報を渡す
			systemInstructionText += 'また、現在日時は' + now + 'であり、これは回答の参考にし、時刻を聞かれるまで時刻情報は提供しないこと(なお、他の日時は無効とすること)。';
			// 名前を伝えておく
			if (aiChat.friendName != undefined) {
				systemInstructionText += '会話相手の名前は' + aiChat.friendName + 'とする。';
			}
			// ランダムトーク機能(利用者が意図(メンション)せず発動)の場合、ちょっとだけ配慮しておく
			if (!aiChat.fromMention) {
				systemInstructionText += 'これらのメッセージは、あなたに対するメッセージではないことを留意し、返答すること(会話相手は突然話しかけられた認識している)。';
			}
			// グラウンディングについてもsystemInstructionTextに追記(こうしないとあまり使わないので)
			if (aiChat.grounding) {
				systemInstructionText += '返答のルール2:Google search with grounding.';
			}
			// URLから情報を取得
			if (aiChat.question !== undefined) {
				const urlexp = RegExp('(https?://[a-zA-Z0-9!?/+_~=:;.,*&@#$%\'-]+)', 'g');
				const urlarray = [...aiChat.question.matchAll(urlexp)];
				if (urlarray.length > 0) {
					for (const url of urlarray) {
						let targetUrl = url[0];
						// YouTubeの短いURLの場合、変換し格納
						if (new RegExp(YOUTUBE_SHORT_URL).test(targetUrl)) {
							targetUrl = YOUTUBE_SITE_URL + 'watch?v=' + url[0].split(YOUTUBE_SHORT_URL)[1];
						}
						// YouTubeのURLが含まれている場合は取り出す(先頭のURLが優先)
						if (new RegExp(YOUTUBE_SITE_URL).test(targetUrl) && youtubeUrl.length == 0) {
							this.log('YouTube URL Detected!:' + targetUrl);
							youtubeUrl = targetUrl;
						} else {
							this.log('URL:' + targetUrl);
						}
						let result: unknown = null;
						try{
							result = await urlToJson(targetUrl);
						} catch (err: unknown) {
							systemInstructionText += '補足として提供されたURLは無効でした:URL=>' + targetUrl;
							this.log('Skip url because error in urlToJson');
							continue;
						}
						const urlpreview: UrlPreview = result as UrlPreview;
						if (urlpreview.title) {
							systemInstructionText +=
								'補足として提供されたURLの情報は次の通り:URL=>' + urlpreview.url
								+'サイト名('+urlpreview.sitename+')、';
							if (!urlpreview.sensitive) {
								systemInstructionText +=
								'タイトル('+urlpreview.title+')、'
								+ '説明('+urlpreview.description+')、'
								+ '質問にあるURLとサイト名・タイトル・説明を組み合わせ、回答の参考にすること。'
								;
								this.log('urlpreview.sitename:' + urlpreview.sitename);
								this.log('urlpreview.title:' + urlpreview.title);
								this.log('urlpreview.description:' + urlpreview.description);
							} else {
								systemInstructionText +=
								'これはセンシティブなURLの可能性があるため、質問にあるURLとサイト名のみで、回答の参考にすること(使わなくても良い)。'
								;
							}
						} else {
							// 多分ここにはこないが念のため
							this.log('urlpreview.title is nothing');
						}
					}
				}
			}
		} else if (isMemory) {
			// 記憶整理
			systemInstructionText = 'ユーザーごとの記憶を効率よく管理するのがあなたの役割です。わかりやすく要約して記憶を整理してください。返答は整理した記憶の内容のみを返却してください(返事は不要)。';
		} else if (isCheck) {
			// センシティブ判定
			systemInstructionText = 'ユーザーの発言をセンシティブかどうか判定するのがあなたの役割です。0か1のみ返却してください。';
		}
		const systemInstruction: GeminiSystemInstruction = {role: 'system', parts: [{text: systemInstructionText}]};

		parts = [{text: aiChat.question}];
		// 通常の問い合わせの場合、ファイルやYouTube動画のURLを添付
		if (!isMemory && !isCheck) {
			// ファイルが存在する場合、ファイルを添付して問い合わせ
			if (files.length >= 1) {
				for (const file of files){
					parts.push(
						{
							inlineData: {
								mimeType: file.type,
								data: file.base64,
							},
						}
					);
				}
			}
			// YouTube動画のURLを指定。2025年4月29日時点の転載。最新情報は <https://ai.google.dev/gemini-api/docs/video-understanding?hl=ja>
			// ** プレビュー: YouTube URL 機能はプレビュー版で、無料でご利用いただけます。料金とレート制限は変更される可能性があります。 **
			// * 1 日にアップロードできる YouTube 動画は 8 時間までです。
			// * リクエストごとにアップロードできる動画は 1 本のみです。
			// * アップロードできるのは公開動画のみです（非公開動画や限定公開動画はアップロードできません）。
			if (youtubeUrl.length > 0) {
				parts.push(
					{
						fileData: {
							fileUri: youtubeUrl,
						},
					}
				);
			}
		}

		// 履歴を追加(記録用は除外)
		let contents: GeminiContents[] = [];
		if (!isMemory && aiChat.history != null) {
			aiChat.history.forEach(entry => {
				// partsが存在する場合はそれを使用（thought_signatureなどメタデータを保持）
				// partsがない場合はcontentからparts配列を生成
				const contentParts: GeminiParts = entry.parts 
					? entry.parts 
					: (entry.content ? [{text: entry.content}] : []);
				contents.push({
					role : entry.role,
					parts: contentParts,
				});
			});
		}
		contents.push({role: 'user', parts: parts});

		let geminiOptions:GeminiOptions = {
			contents: contents,
			systemInstruction: systemInstruction,
		};

		const needsSearchWords = aiChat.grounding || /検索|調べて|最新の|調査|明日|過去|去年/.test(aiChat.question);
		const needsFunctionCallingWords = /タイムライン|さんの|ユーザーの|発言|投稿|サーバーの|ローカル|Misskeyの/.test(aiChat.question);
		if (!isMemory && !isCheck) {
			if (needsFunctionCallingWords) {
					geminiOptions.tools = [{
							functionDeclarations: getGeminiFunctionSchema()
					}];
			}
			else if (needsSearchWords || aiChat.grounding) {
					// 通常の問い合わせ、かつ、設定がある場合、gemini api grounding support. ref:https://github.com/google-gemini/cookbook/blob/09f3b17df1751297798c2b498cae61c6bf710edc/quickstarts/Search_Grounding.ipynb
					// Google検索が優先される場合
					geminiOptions.tools = [{ google_search: {} }];
			} else {
					// Function Calling対応：通常の問い合わせの場合、利用可能な関数を追加
					geminiOptions.tools = [{
							functionDeclarations: getGeminiFunctionSchema()
					}];
			}
		}
		let options: CallGeminiOptions = {
			url: aiChat.api,
			searchParams: {
				key: aiChat.key,
			},
			json: geminiOptions,
			userId: aiChat.userId,
		};

		this.log(JSON.stringify(options));
		let coreResponse = await this.genTextByGeminiCore(options);
		let responseText = coreResponse.text;
		let responseParts = coreResponse.parts;
		// 結果が空文字だった場合、Gemini Flash API(最新版)で再実行 と思っていたがv3はかなり変更があるのでやめておく
		if (responseText === '') {
			this.log('一度エラーになったので、GEMINI_35_FLASH_APIで再実行');
			options.url = GEMINI_35_FLASH_API;
			const retryResponse = await this.genTextByGeminiCore(options);
			responseText = retryResponse.text;
			responseParts = retryResponse.parts;
		}
		return { text: responseText, parts: responseParts };
	}

	@bindThis
	private async genTextByGeminiCore(options: CallGeminiOptions): Promise<GeminiCoreResponse> {
		let responseText: string = '';
		let responseParts: GeminiParts = [];
		try {
			let res_data: any = null;
			res_data = await got.post({
				url: options.url,
				searchParams: options.searchParams,
				json: options.json,
				parseJson: (res: string) => JSON.parse(res)
			}).json();
			this.log(JSON.stringify(res_data));
			const parts = res_data?.candidates?.[0]?.content?.parts;

			// Function Callsの処理
			if (Array.isArray(parts) && parts.length > 0) {
				for (let i = 0; i < parts.length; i++) {
					const functionCall = parts[i]?.functionCall;
					if (functionCall) {
						this.log(`Function call detected: ${functionCall.name}`);
						const callData: FunctionCall = {
							name: functionCall.name,
							id: functionCall.id,
							arguments: functionCall.args || {}
						};
						// userId が指定されていない場合、現在のユーザーIDを自動入力
						if (functionCall.name === 'users_notes' && !callData.arguments.userId && options.userId) {
							callData.arguments.userId = options.userId;
						}
						const result = await this.functionExecutor!.execute(callData);
						this.log(`Function result: ${result}`);
						// 関数の結果をcontentsに追加して再度APIを呼び出す
						if (options.json.contents) {
							const parsedResult = JSON.parse(result);
							// レスポンスが配列の場合、オブジェクトでラップ
							const responseValue = Array.isArray(parsedResult) ? { items: parsedResult } : parsedResult;

							// モデルのレスポンスパーツ全体を保存（thought_signature等を含む）
							options.json.contents.push({
								role: 'model',
								parts: parts
							});
							// FunctionResponse に id を含める
							options.json.contents.push({
								role: 'user',
								parts: [{
									functionResponse: {
										name: callData.name,
										response: responseValue,
										...(callData.id && { id: callData.id })
									}
								} as any]
							});
							// 再度APIを呼び出す
							return await this.genTextByGeminiCore(options);
						}
					}
				}
			}

				if (Array.isArray(parts) && parts.length > 0) {
				// パーツ全体を保存（thought_signatureなど含む）
				responseParts = parts;
				
				for (let i = 0; i < parts.length; i++) {
					// 思考過程を出力したやつの場合、無視
					if (parts[i]?.thought === 'true') continue;
					const text = parts[i]?.text;
					// 0か1の文字列の場合はそのまま返す
					if (typeof text === 'string' && /^[01]$/.test(text)) {
						return { text, parts: responseParts };
					}
					// 上記以外で先頭から末尾が数字と英字で表現できる内容の場合は無視する(LLMのレスポンスがおかしいため)
					if (typeof text === 'string' && !/^[0-9a-zA-Z]+$/.test(text)) {
						if (i > 0) responseText += '\n...\n\n';
						responseText += text;
					}
					// LLMが気を利かせてよくわからない参考をつけている場合は削除
					if (/\n参考\(1\)/.test(responseText)) {
						responseText = responseText.split('\n参考(1)')[0];
						this.log('**LLMが気を利かせてよくわからない参考をつけているので削除**\n' + responseText.replaceAll(/\n/g, '<br>'));
					}
					// 長すぎるパターンはここで短くしておく
					if (responseText.length > 2000) {
						responseText = responseText.slice(0, 2000) + '(...省略されました...)';
						this.log('長すぎたため、途中から省略:' + responseText.replaceAll(/\n/g, '<br>'));
					}
				}
			}
			// groundingMetadataを取得
			let groundingMetadata = '';
			// 参考サイト情報について処理
			const groundingChunks = res_data?.candidates?.[0]?.groundingMetadata?.groundingChunks;
			if (Array.isArray(groundingChunks)) {
				let checkMaxLength = groundingChunks.length;
				// 参考サイトが多すぎる場合があるので、3つに制限
				if (checkMaxLength > 3) checkMaxLength = 3;
				if (responseText.length + groundingMetadata.length > 2600) {
					groundingMetadata += '参考リンクは省略';
				} else if (responseText.length + groundingMetadata.length > 2400 && checkMaxLength == 3) {
					checkMaxLength = 1;
				} else if (responseText.length + groundingMetadata.length > 2000 && checkMaxLength == 3) {
					checkMaxLength = 2;
				}
				for (let i = 0; i < checkMaxLength; i++) {
					const web = groundingChunks[i]?.web;
					if (web?.uri && web?.title) {
						// 300文字を超えないリンクの場合のみ載せる
						if (web.uri.length < 300) {
							groundingMetadata += `参考(${i + 1}): [${web.title}](${web.uri})\n`;
						} else {
							groundingMetadata += `参考(${i + 1}): ${web.title}(リンクなし)\n`;
						}
					}
				}
			}
			// 検索ワードについて処理
			const webSearchQueries = res_data?.candidates?.[0]?.groundingMetadata?.webSearchQueries;
			if (Array.isArray(webSearchQueries) && webSearchQueries.length > 0) {
				groundingMetadata += '検索ワード: ' + webSearchQueries.join(',') + '\n';
			}
			if (groundingMetadata) {
				responseText += '\n' + groundingMetadata;
			}
		} catch (err: unknown) {
			this.log('Error By Call Gemini');
			if (err instanceof HTTPError) {
				// HTTPErrorの場合、レスポンスのボディを取得
				this.log(`HTTP Error: ${err.response.statusCode} ${err.response.statusMessage}`);
				// レスポンスのボディからエラーメッセージを取得
				if (err.response.body) {
					let responseText = err.response.body.toString();
					try {
						const errorData = JSON.parse(responseText);
						if (errorData.error && errorData.error.message) {
							responseText = errorData.error.message;
						}
					} catch (jsonErr) {
						this.log('Failed to parse error response as JSON');
					}
					this.log(`Response Body: ${responseText}`);
				}
			} else if (err instanceof Error) {
				this.log(`${err.name}\n${err.message}\n${err.stack}`);
			}
		}
		return { text: responseText, parts: responseParts };
	}

	@bindThis
	private async genTextByPLaMo(aiChat: AiChat, enableFunctionCalling: boolean = true) {
		this.log('Generate Text By PLaMo...');

		const messages: PLaMoMessage[] = [];
		if (aiChat.prompt?.trim()) {
			messages.push({ role: 'system', content: aiChat.prompt });
		}
		if (aiChat.history) {
			for (const entry of aiChat.history) {
				if (!entry.content) continue;
				messages.push({
					role: entry.role === 'model' ? 'assistant' : entry.role === 'assistant' ? 'assistant' : 'user',
					content: entry.content,
				});
			}
		}
		messages.push({ role: 'user', content: aiChat.question });

		const model = config.pLaMoModel?.trim() || PLAMO_MODEL;
		const options = {
			url: aiChat.api,
			headers: {
				Authorization: 'Bearer ' + aiChat.key
			},
			json: {
				model,
				messages,
				max_tokens: 2048,
				...(enableFunctionCalling ? {
					tools: getOpenAIFunctionSchema(),
					tool_choice: 'auto' as const,
				} : {}),
				...(aiChat.userId ? { safety_identifier: aiChat.userId } : {}),
			},
		};
		this.log(JSON.stringify({
			url: options.url,
			model,
			messageCount: messages.length,
			max_tokens: options.json.max_tokens,
			functionCallingEnabled: enableFunctionCalling,
		}));
		try {
			for (let round = 0; round <= 5; round++) {
				const resData = await got.post({
					url: options.url,
					headers: options.headers,
					json: options.json,
					parseJson: (res: string) => JSON.parse(res)
				}).json<PLaMoResponse>();
				this.log(JSON.stringify(resData));

				const responseMessage = resData.choices?.[0]?.message;
				const toolCalls = responseMessage?.tool_calls;
				if (!toolCalls || toolCalls.length === 0) {
					return responseMessage?.content ?? null;
				}
				if (!enableFunctionCalling) {
					throw new Error('PLaMo returned tool calls when function calling is disabled.');
				}
				if (round === 5) {
					throw new Error('PLaMo exceeded the maximum number of function-calling rounds.');
				}

				messages.push({
					role: 'assistant',
					content: responseMessage.content ?? null,
					tool_calls: toolCalls,
				});
				for (const toolCall of toolCalls) {
					if (!toolCall.id || !toolCall.function?.name) {
						throw new Error('PLaMo returned an invalid tool call.');
					}
					const args = JSON.parse(toolCall.function.arguments || '{}') as Record<string, any>;
					if (toolCall.function.name === 'users_notes' && !args.userId && aiChat.userId) {
						args.userId = aiChat.userId;
					}
					const result = await this.functionExecutor!.execute({
						name: toolCall.function.name,
						id: toolCall.id,
						arguments: args,
					});
					messages.push({
						role: 'tool',
						tool_call_id: toolCall.id,
						content: result,
					});
				}
			}
			throw new Error('PLaMo function-calling loop ended unexpectedly.');
		} catch (err: unknown) {
			this.log('Error By Call PLaMo');
			if (err instanceof HTTPError) {
				this.log(`HTTP ${err.response.statusCode}: ${err.response.body}`);
			}
			if (err instanceof Error) {
				this.log(`${err.name}\n${err.message}\n${err.stack}`);
			}
		}
		return null;
	}

	@bindThis
	private async genTextBySarashina(aiChat: AiChat) {
		this.log('Generate Text By Sarashina...');

		const messages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [];
		if (aiChat.prompt?.trim()) {
			messages.push({ role: 'system', content: aiChat.prompt });
		}
		if (aiChat.history) {
			for (const entry of aiChat.history) {
				if (!entry.content) continue;
				messages.push({
					role: entry.role === 'model' ? 'assistant' : entry.role === 'assistant' ? 'assistant' : 'user',
					content: entry.content,
				});
			}
		}
		messages.push({ role: 'user', content: aiChat.question });

		const model = config.sarashinaModel?.trim() || SARASHINA_MODEL;
		const options = {
			url: aiChat.api,
			headers: {
				Authorization: 'Bearer ' + aiChat.key
			},
			json: {
				model,
				messages,
				max_completion_tokens: 2048,
			},
		};
		this.log(JSON.stringify({
			url: options.url,
			model,
			messageCount: messages.length,
			max_completion_tokens: options.json.max_completion_tokens,
		}));
		try {
			const resData: any = await got.post({
				url: options.url,
				headers: options.headers,
				json: options.json,
				parseJson: (res: string) => JSON.parse(res)
			}).json();
			this.log(JSON.stringify(resData));
			return resData?.choices?.[0]?.message?.content ?? null;
		} catch (err: unknown) {
			this.log('Error By Call Sarashina');
			if (err instanceof HTTPError) {
				this.log(`HTTP ${err.response.statusCode}: ${err.response.body}`);
			}
			if (err instanceof Error) {
				this.log(`${err.name}\n${err.message}\n${err.stack}`);
			}
		}
		return null;
	}

	@bindThis
	private async note2base64File(notesId: string) {
		const noteData = await this.ai.api('notes/show', { noteId: notesId }) as { files?: any[] };
		let files: base64File[] = [];
		if (noteData?.files && Array.isArray(noteData.files)) {
			for (let i = 0; i < noteData.files.length; i++) {
				let fileType = noteData.files[i]?.type;
				if (noteData.files[i]?.name) {
					if (fileType === 'application/octet-stream' || fileType === 'application/xml') {
						fileType = 'text/plain';
					}
				}
				let filelUrl = noteData.files[i]?.thumbnailUrl || noteData.files[i]?.url;
				if (fileType && filelUrl) {
					try {
						this.log('filelUrl:' + filelUrl);
						const file = await urlToBase64(filelUrl);
						const base64file: base64File = { type: fileType, base64: file };
						files.push(base64file);
					} catch (err: unknown) {
						if (err instanceof Error) {
							this.log(`${err.name}\n${err.message}\n${err.stack}`);
						}
					}
				}
			}
		}
		return files;
	}

	// センシティブメッセージの判定(ユーザー名とホスト名もチェック対象に含む)
	private isSensitiveMessage(msg: Message): boolean {
		const checkText = `${msg.user.username}@${msg.user.host}: ${msg.extractedText || msg.text || ''}`;
		this.log(`DEBUG:isSensitiveMessage check: ${checkText}`);
		return this.aichatSensitiveWords.some(keyword => checkText.includes(keyword));
	}

	// センシティブ送信回数を取得
	private getSensitiveCount(userId: string): number {
		this.log(`DEBUG:getSensitiveCount check: ${userId}`);
		let record = this.aichatSensitive?.findOne({ userId });
		return record ? record.count : 0;
	}

	// センシティブメッセージ送信回数を記録
	private incrementSensitiveCount(userId: string): number {
		let count = this.getSensitiveCount(userId);
		count += 1;
		this.log(`DEBUG:incrementSensitiveCount: ${userId} -> ${count}`);
		this.aichatSensitive?.update({ userId, count });
		return count;
	}

	private async checkUsableAiChat(msg: Message) {
		// センシティブ回数チェック(既定の回数を超えた場合、返信しない)
		if (this.getSensitiveCount(msg.userId) >= SENSITIVE_LIMIT) {
			this.log(`User ${msg.userId} has exceeded the sensitive message limit.`);
			return {
				reaction: 'no_entry_sign'
			};
		}
		// センシティブメッセージ判定(configで指定した文字列かを機械的にチェック)
		if (this.isSensitiveMessage(msg)) {
			const count = this.incrementSensitiveCount(msg.userId);
			this.log(`User ${msg.userId} sent a sensitive message. Count: ${count}`);
			return {
				reaction: 'no_entry_sign'
			};
		}
		// 適当なタイミングでAIによるセンシティブメッセージ判定
		if (++this.timing >= SENSITIVE_CHECK_TIMING) {
			this.log(`AI sensitivity check triggered for message from ${msg.userId}(count:${this.timing})`);
			this.timing = 0;
			if(await this.isSensitiveCheckAI(msg.extractedText)) {
				const count = this.incrementSensitiveCount(msg.userId);
				this.log(`AI detected sensitive content in message from ${msg.userId}. Count: ${count}`);
				return {
					reaction: 'no_entry_sign'
				};
			}
		}
		this.log(`this.timing: ${this.timing}`);
		return false;
	}

	@bindThis
	private async mentionHook(msg: Message) {
		if (!msg.includes([this.name])) {
			return false;
		} else {
			this.log('AiChat requested');
		}

		// 画像生成リクエストの場合の処理を実行(記憶機能などはなし。画像生成に失敗した場合は通常のAIチャットにフォールバック)
		if (msg.includes(['画像生成', 'image', '画像', 'draw', 'generate image'])) {
			this.log('Image generation requested');
			try {
				const prompt = msg.extractedText
					.replace(new RegExp(this.name, 'i'), '')
					// .replace(/画像生成|image|画像|draw|generate image/gi, '')
					.trim();

				const generatedImage = await this.genImageByGemini(prompt);
				if (generatedImage) {
					const file = await this.ai.upload(generatedImage, {
						filename: 'generated-image.png',
						contentType: 'image/png'
					});

					const modelName = GEMINI_20_FLASH_PREVIEW_IMAGE_MODEL;
					this.log('Replying with generated image...');
					msg.reply(`画像を生成しました！\n#AiImage #${modelName}`, { file });

					return {
						reaction: 'like'
					};
				}
			} catch (err) {
				this.log(`Image generation error: ${err}`);
				msg.reply('申し訳ございません、画像生成に失敗してしまいました...');
				return {
					reaction: 'confused'
				};
			}
		}

		// センシティブメッセージ判定
		const checkResult = await this.checkUsableAiChat(msg);
		if (checkResult) {
			return checkResult
		}

		// msg.idをもとにnotes/conversationを呼び出し、会話中のidかチェック
		const conversationData = await this.ai.api('notes/conversation', { noteId: msg.id });

		// aichatHistに該当のポストが見つかった場合は会話中のためmentionHoonkでは対応しない
		let exist : AiChatHist | null | undefined;
		if (Array.isArray(conversationData)) {
			for (const message of conversationData) {
				exist = this.aichatHist?.findOne({
					postId: message.id
				});
				if (exist) return false;
			}
		}

		// タイプを決定
		let type = this.getDefaultApiType();
		if (msg.includes([KIGO + TYPE_GEMINI])) {
			type = TYPE_GEMINI;
		} else if (msg.includes([KIGO + 'chatgpt4'])) {
			type = 'chatgpt4';
		} else if (msg.includes([KIGO + 'chatgpt'])) {
			type = 'chatgpt3.5';
		} else if (msg.includes([KIGO + TYPE_PLAMO])) {
			type = TYPE_PLAMO;
		} else if (msg.includes([KIGO + TYPE_SARASHINA])) {
			type = TYPE_SARASHINA;
		}
		const current : AiChatHist = {
			postId: msg.id,
			createdAt: Date.now(),// 適当なもの
			type: type,
			fromMention: true,
		};
		// 引用している場合、情報を取得しhistoryとして与える
		if (msg.quoteId) {
			const quotedNote = await this.ai.api('notes/show', {
				noteId: msg.quoteId,
			}) as { text?: string };
			current.history = [
				{
					role: 'user',
					content:
						'ユーザーが与えた前情報である、引用された文章: ' +
						(quotedNote.text ?? ''),
				},
			];
		}
		// AIに問い合わせ
		const result = await this.handleAiChat(current, msg);

		if (result) {
			return {
				reaction: 'like'
			};
		}
		return false;
	}

	@bindThis
	private async contextHook(key: any, msg: Message) {
		this.log('contextHook...');
		if (msg.text == null) return false;

		// msg.idをもとにnotes/conversationを呼び出し、該当のidかチェック
		const conversationData = await this.ai.api('notes/conversation', { noteId: msg.id });

		// 結果がnullやサイズ0の場合は終了
		if (!Array.isArray(conversationData) || conversationData.length == 0 ) {
			this.log('conversationData is nothing.');
			return false;
		}

		// aichatHistに該当のポストが見つからない場合は終了
		let exist : AiChatHist | null | undefined;
		if (Array.isArray(conversationData)) {
			for (const message of conversationData) {
				exist = this.aichatHist?.findOne({
					postId: message.id
				});
				// 見つかった場合はそれを利用
				if (exist) break;
			}
		}
		if (!exist) {
			this.log('conversationData is not found.');
			return false;
		}
		this.log(exist.type + ':' + exist.postId);
		// if (exist.history) {
		// 	for (const his of exist.history) {
		// 		this.log(his.role + ':' + his.content);
		// 	}
		// }

				// センシティブメッセージ判定
		const checkResult = await this.checkUsableAiChat(msg);
		if (checkResult) {
			return checkResult
		}

		// AIに問い合わせ
		const result = await this.handleAiChat(exist, msg);

		// 問い合わせ結果が適切な場合、unsubscribe&removeし、回答。今回のでsubscribe,insert,timeout設定
		this.log('unsubscribeReply & remove.');
		this.unsubscribeReply(key);
		this.aichatHist?.remove(exist);

		if (result) {
			return {
				reaction: 'like'
			};
		}
		return false;
	}

	@bindThis
	private async aichatRandomTalk() {
		this.log('AiChat(randomtalk) started');
		const tl = await this.ai.api('notes/local-timeline', {
			limit: 30
		});
		if (!Array.isArray(tl)) {
			this.log('local-timeline result is not an array.');
			return false;
		}
		const interestedNotes = tl.filter(note =>
			note.userId !== this.ai.account.id &&
			note.text != null &&
			note.replyId == null &&
			note.renoteId == null &&
			note.cw == null &&
			note.files.length == 0 &&
			!note.user.isBot
		);

		// 対象が存在しない場合は処理終了
		if (interestedNotes == undefined || interestedNotes.length == 0) return false;

		// ランダムに選択
		const choseNote = interestedNotes[Math.floor(Math.random() * interestedNotes.length)];

		// aichatHistに該当のポストが見つかった場合は会話中のためaichatRandomTalkでは対応しない
		let exist : AiChatHist | undefined | null;

		// 選択されたノート自体が会話中のidかチェック
		exist = this.aichatHist?.findOne({
			postId: choseNote.id
		});
		if (exist) return false;

		// msg.idをもとにnotes/childrenを呼び出し、会話中のidかチェック
		const childrenData = await this.ai.api('notes/children', { noteId: choseNote.id });
		if (Array.isArray(childrenData)) {
			for (const message of childrenData) {
				exist = this.aichatHist?.findOne({
					postId: message.id
				});
				if (exist) return false;
			}
		}

		// msg.idをもとにnotes/conversationを呼び出し、会話中のidかチェック
		const conversationData = await this.ai.api('notes/conversation', { noteId: choseNote.id });
		if (Array.isArray(conversationData)) {
			for (const message of conversationData) {
				exist = this.aichatHist?.findOne({
					postId: message.id
				});
				if (exist) return false;
			}
		}

		// 確率をクリアし、親愛度が指定以上、かつ、Botでない場合のみ実行
		if (Math.random() < this.randomTalkProbability) {
			this.log('AiChat(randomtalk) targeted: ' + choseNote.id);
		} else {
			this.log('AiChat(randomtalk) is end.');
			return false;
		}
		const friend: Friend | null = this.ai.lookupFriend(choseNote.userId);
		if (friend == null || friend.love < 2) {
			this.log('AiChat(randomtalk) end.Because there was not enough affection.');
			return false;
		} else if (choseNote.user.isBot) {
			this.log('AiChat(randomtalk) end.Because message author is bot.');
			return false;
		}

		const current : AiChatHist = {
			postId: choseNote.id,
			createdAt: Date.now(),// 適当なもの
			type: this.getDefaultApiType(),
			fromMention: false,		// ランダムトークの場合はfalseとする
		};
		// AIに問い合わせ
		let targetedMessage = choseNote;
		if (choseNote.extractedText == undefined) {
			const data = await this.ai.api('notes/show', { noteId: choseNote.id });
			targetedMessage = new Message(this.ai, data);
		}
		const result = await this.handleAiChat(current, targetedMessage);

		if (result) {
			return {
				reaction: 'like'
			};
		}
		return false;
	}

	// ユーザーの記憶を取得
	private getUserMemory(userId: string): string[] {
		const mem = this.aichatMemory?.findOne({ userId });
		return mem?.memory ?? [];
	}

	// 古い記憶をAIで要約する
	private async summarizeMemoryAI(userId: string): Promise<string[]> {
		const mem = this.aichatMemory?.findOne({ userId });
		if (!mem || mem.memory.length <= MEMORY_MAX) return mem?.memory ?? [];
		const memoryText = mem.memory.join('\n');
		const prompt = `
あなたは藍とは別の存在であり、藍とユーザーの会話を整理する記憶管理AIです。以下は過去の記憶です。\n
---\n
${memoryText}\n
---\n
この記憶を、重要な点(ユーザーとの約束、ユーザーが気になっているもの(好み)、気にした場所、藍に求めること、記憶してほしいことなど)を残し、記憶の種類ごとに箇条書きで要約してください。この際、AIの挙動やURLや重要でない情報を除き、最大300文字でまとめてください(返事は不要で、記憶情報のみ返却すること)。
`;
		let summary: string = '';
		const defaultApiType = this.getDefaultApiType();
		if (defaultApiType === TYPE_GEMINI && config.geminiProApiKey) {
			const aiChat: AiChat = {
				question: prompt,
				prompt: '',
				api: GEMINI_25_FLASH_API,
				key: config.geminiProApiKey,
				history: [],
				fromMention: true // 要約はメンションから来たものとする
			};
			summary = (await this.genTextByGemini(aiChat, [], true)).text;
		} else if (defaultApiType === TYPE_PLAMO && config.pLaMoApiKey) {
			const aiChat: AiChat = {
				question: prompt,
				prompt: '',
				api: PLAMO_API,
				key: config.pLaMoApiKey,
				history: [],
				fromMention: true // 要約はメンションから来たものとする
			};
			summary = await this.genTextByPLaMo(aiChat, false) ?? '';
		} else if (defaultApiType === TYPE_SARASHINA && config.sarashinaApiKey) {
			const aiChat: AiChat = {
				question: prompt,
				prompt: '',
				api: SARASHINA_API,
				key: config.sarashinaApiKey,
				history: [],
				fromMention: true // 要約はメンションから来たものとする
			};
			summary = await this.genTextBySarashina(aiChat) ?? '';
		}
		if (summary && summary.trim().length > 0) {
			return summary.split('\n').map(m => m.trim()).filter(m => m.length > 0);
		} else {
			this.log('AIによる要約に失敗しました。直近の記憶のみを残します。');
			return mem.memory.slice(-MEMORY_MAX); // 要約失敗時は直近だけ残す
		}
	}

	// ユーザーの記憶に追加（AI要約処理付き）
	private async addUserMemory(userId: string, text: string) {
		const normizeText = text.trim().replace(/\$\[\w+\.?\w* (.+?)\]/g, '$1').replace('[', '「').replace(']', '」').replace(/"'/g, '“'); // MFMのフォント記法を正規化
		let mem = this.aichatMemory?.findOne({ userId });
		if (!mem) {
			mem = this.aichatMemory?.insertOne({ userId, memory: [] });
		}
		mem?.memory.push(normizeText);
		// 純粋記憶数を超過した場合、AI要約処理を行う
		if (mem){
			if(mem.memory.length > MEMORY_MAX) {
				this.log(`${userId}: User memory exceeded the limit. Summarizing...`);
				mem.memory = await this.summarizeMemoryAI(userId);
			}
			this.aichatMemory?.update(mem);
		}
	}

		// センシティブかどうかをAIで判定する
	private async isSensitiveCheckAI(text: string): Promise<boolean> {
		const prompt = `
あなたは藍とは別の存在であり、ユーザーの発言をセンシティブかどうか判定する表現判定AIです。\n
---\n
${text}\n
---\n
この発言が性的な表現や不適切な表現が含まれている場合、1を返してください。それ以外の場合は0を返してください。\n
返すのは、必ず1または0の数字1文字のみとし、他の文字列は含めないでください。
`;
		let responseText: string = '';
		const defaultApiType = this.getDefaultApiType();
		if (defaultApiType === TYPE_GEMINI && config.geminiProApiKey) {
			const aiChat: AiChat = {
				question: prompt,
				prompt: '',
				api: GEMINI_25_FLASH_API,
				key: config.geminiProApiKey,
				history: [],
				fromMention: true // 判定はメンションから来たものとする
			};
			responseText = (await this.genTextByGemini(aiChat, [], false, true)).text ?? '';
		} else if (defaultApiType === TYPE_PLAMO && config.pLaMoApiKey) {
			const aiChat: AiChat = {
				question: prompt,
				prompt: '',
				api: PLAMO_API,
				key: config.pLaMoApiKey,
				history: [],
				fromMention: true // 判定はメンションから来たものとする
			};
			responseText = await this.genTextByPLaMo(aiChat, false) ?? '';
		} else if (defaultApiType === TYPE_SARASHINA && config.sarashinaApiKey) {
			const aiChat: AiChat = {
				question: prompt,
				prompt: '',
				api: SARASHINA_API,
				key: config.sarashinaApiKey,
				history: [],
				fromMention: true // 判定はメンションから来たものとする
			};
			responseText = await this.genTextBySarashina(aiChat) ?? '';
		}
		if (responseText && responseText.trim().length > 0) {
			return responseText.trim() === '1';
		} else {
			this.log('AIによる判定に失敗しました(問題なし扱い)');
			return false;
		}
	}

	@bindThis
	private async handleAiChat(exist: AiChatHist, msg: Message) {
		let text: string | null, aiChat: AiChat;
		let modelResponseParts: GeminiParts = [];
		let prompt: string = '';
		if (config.prompt) {
			prompt = config.prompt;
		}
		const reName = RegExp(this.name, 'i');
		let reKigoType = RegExp(KIGO + exist.type, 'i');
		const extractedText = msg.extractedText;
		if (extractedText == undefined || extractedText.length == 0) return false;

		// Gemini API用にAPIのURLと置き換え用タイプを変更
		if (msg.includes([KIGO + GEMINI_FLASH])) {
			exist.api = GEMINI_35_FLASH_API;
			reKigoType = RegExp(KIGO + GEMINI_FLASH, 'i');
		} else if (msg.includes([KIGO + GEMINI_PRO])) {
			exist.api = GEMINI_25_PRO_API;
			reKigoType = RegExp(KIGO + GEMINI_PRO, 'i');
		}

		// groudingサポート
		if (msg.includes([GROUNDING_TARGET])) {
			exist.grounding = true;
		}
		// 設定で、デフォルトgroundingがONの場合、メンションから来たときは強制的にgroundingをONとする(ランダムトークの場合は勝手にGoogle検索するのちょっと気が引けるため...)
		if (exist.fromMention && config.aichatGroundingWithGoogleSearchAlwaysEnabled) {
			exist.grounding = true;
		}

		const friend: Friend | null = this.ai.lookupFriend(msg.userId);
		let friendName: string | undefined;
		if (friend != null && friend.name != null) {
			friendName = friend.name;
		} else if (msg.user.name) {
			friendName = msg.user.name;
		} else {
			friendName = msg.user.username;
		}

		const question = extractedText
							.replace(reName, '')
							.replace(reKigoType, '')
							.replace(GROUNDING_TARGET, '')
							.trim();

		// ここで記憶を取得し、プロンプトに追加
		const userMemory = this.getUserMemory(msg.userId);
		if (userMemory.length > 0) {
			prompt += `\n【あなたの記憶】: ${userMemory.join('\n')}\n`;
		}
		switch (exist.type) {
			case TYPE_GEMINI:
				// geminiの場合、APIキーが必須
				if (!config.geminiProApiKey) {
					msg.reply(serifs.aichat.nothing(exist.type));
					return false;
				}
				const base64Files: base64File[] = await this.note2base64File(msg.id);
				aiChat = {
					question: question,
					prompt: prompt,
					api: GEMINI_35_FLASH_API,
					key: config.geminiProApiKey,
					history: exist.history,
					friendName: friendName,
					fromMention: exist.fromMention,
					userId: msg.userId
				};
				if (exist.api) {
					aiChat.api = exist.api;
				}
				if (exist.grounding) {
					aiChat.grounding = exist.grounding;
				}
				const geminiResponse = await this.genTextByGemini(aiChat, base64Files);
				text = geminiResponse.text;
				modelResponseParts = geminiResponse.parts;
				break;

			case TYPE_PLAMO:
				// PLaMoの場合、APIキーが必須
				if (!config.pLaMoApiKey) {
					msg.reply(serifs.aichat.nothing(exist.type));
					return false;
				}
				aiChat = {
					question: question,
					prompt: prompt,
					api: PLAMO_API,
					key: config.pLaMoApiKey,
					history: exist.history,
					friendName: friendName,
					fromMention: exist.fromMention,
					userId: msg.userId
				};
				text = await this.genTextByPLaMo(aiChat);
				break;

			case TYPE_SARASHINA:
				// Sarashinaの場合、APIキーが必須
				if (!config.sarashinaApiKey) {
					msg.reply(serifs.aichat.nothing(exist.type));
					return false;
				}
				aiChat = {
					question: question,
					prompt: prompt,
					api: SARASHINA_API,
					key: config.sarashinaApiKey,
					history: exist.history,
					friendName: friendName,
					fromMention: exist.fromMention,
					userId: msg.userId
				};
				text = await this.genTextBySarashina(aiChat);
				break;

			default:
				msg.reply(serifs.aichat.nothing(exist.type));
				return false;
		}

		if (text == null || text == '') {
			this.log('The result is invalid. It seems that tokens and other items need to be reviewed.')
			msg.reply(serifs.aichat.error(exist.type));
			return false;
		}
		// 後処理(AIが苦手そうなところをサポート)
		const processedText: string = this.postProcess(text);

		this.log('Replying...');
		let replyId:string = '';
		// フォロワー限定投稿の場合もDMで返信しておく
		if (msg.visibility == "followers") {
			const postData = {
				replyId: msg.id,
				text: serifs.aichat.post(processedText, exist.type),
			};
			const reply: Message|undefined = await this.ai.sendMessage(msg.userId, postData);
			if (reply?.id) {
				replyId = reply.id
			}
		} else {
			const reply: Message|undefined = await msg.reply(serifs.aichat.post(processedText, exist.type));
			if (reply?.id) {
				replyId = reply.id
			}
		}
		this.log('replyId:' + replyId);

		// 履歴に登録
		if (!exist.history) {
			exist.history = [];
		}
		exist.history.push({ role: 'user', content: question });
		// modelResponsePartsが存在する場合はそれを保存、なければcontentを保存
		exist.history.push({
			role: 'model',
			content: processedText,
			...(modelResponseParts.length > 0 && { parts: modelResponseParts })
		});
		// 履歴が10件を超えた場合、古いものを削除
		if (exist.history.length > 10) {
			exist.history.shift();
		}
		this.aichatHist?.insertOne({
			postId: replyId,
			createdAt: Date.now(),
			type: exist.type,
			api: aiChat.api,
			history: exist.history,
			grounding: exist.grounding,
			fromMention: exist.fromMention,
		});

		this.log('Subscribe&Set Timer...');

		// メンションをsubscribe
		this.subscribeReply(replyId, replyId);

		// タイマーセット
		this.setTimeoutWithPersistence(TIMEOUT_TIME, {
			id: replyId
		});

		// --- ここでAIに新しい記憶を生成させて保存 ---
		// AIに「今までの記憶」「今回の質問」「今回の回答」を渡し、「新しい記憶」を生成するよう依頼
// 		this.log('Updating memory...');
// 		const memoryPrompt = `
// あなたはユーザーの記憶管理AIです。以下は今までの記憶です。
// ${userMemory.join('\n')}
// 今回の質問: ${question}
// 今回の回答: ${processedText}
// これらを踏まえて、今後の会話に役立つように記憶をアップデートしてください(URLは記録不要、AIができることも記録不要(できることが増える可能性があるため)、ユーザーがどういう人物か、自分がどういう雰囲気を求められているかを重点的に記憶するように)。
// `;
		// let newMemory: string = '';
		// switch (exist.type) {
		// 	case TYPE_GEMINI:
		// 		// Gemini APIで記憶生成
		// 		if (!config.geminiProApiKey) {
		// 			return false;
		// 		}
		// 		const memoryAiChat: AiChat = {
		// 			question: memoryPrompt,
		// 			prompt: '',
		// 			api: GEMINI_25_FLASH_API,
		// 			key: config.geminiProApiKey,
		// 			history: [],
		// 			friendName: friendName,
		// 			fromMention: true // 記憶の生成はメンションから来たものとする
		// 		};
		// 		newMemory = await this.genTextByGemini(memoryAiChat, [], true) ?? '';
		// 		break;
		// 	case TYPE_PLAMO:
		// 		if (!config.pLaMoApiKey) {
		// 			return false;
		// 		}
		// 		const memoryAiChatPlamo: AiChat = {
		// 			question: memoryPrompt,
		// 			prompt: '',
		// 			api: PLAMO_API,
		// 			key: config.pLaMoApiKey,
		// 			history: [],
		// 			friendName: friendName,
		// 			fromMention: true // 記憶の生成はメンションから来たものとする
		// 		};
		// 		newMemory = await this.genTextByPLaMo(memoryAiChatPlamo) ?? '';
		// 		break;
		// 	default:
		// 		break;
		// }
		const newMemory = `今回の質問: ${question}
		今回の回答: ${processedText}
		`
		// 新しい記憶を保存
		if (newMemory && newMemory.trim().length > 0) {
			await this.addUserMemory(msg.userId, newMemory);
		}

		return true;
	}

	@bindThis
	private postProcess(message: string) {
		// Misskeyで破壊されがちなMarkdownのリスト記法について対処
		message = message.replaceAll(/^(\s*)\* */g, '$1・');

		// 絵文字部分について対処
		const matchesEmoji = [...message.matchAll(/:(.*?):/g)];
		matchesEmoji.forEach(match => {
			// :で囲われた中の\はたぶんおかしいので変換
			const fixed = match[1].replaceAll(/\\/g,'');
			message.replace(match[1], fixed);
		});
		// MFMについて対処
		message = message
			.replaceAll(/\]\$/g, ']')// よくわからないが
			.replaceAll(/\}\[font/g, '$[font')// fontの開始ミスを訂正
			.replaceAll(/([^$])\[font/g, '$1$[font')// fontの開始ミスを訂正
			.replaceAll(/\$\[\$font/g, '$[font')// fontの開始ミスを訂正2
			.replaceAll(/ font\]/g, ' ')// fontの使い方の勘違いを訂正
			.replaceAll(/\$\[fg\.color=\w{3,} \]/g, '')// 何も文字がないものは削除
			.replaceAll(/\$$/g, '')// 末尾の$マークはなにかのミスと思われるため削除
			.replaceAll(/[\}\]]\$ /g, ']')// "}$ "や"]$"も]のミスだと思われる...
			.replaceAll(/>\[(\w{2}).color/g, '$[$1.color')// colorの指定ミスを訂正
			.replaceAll(/\$[\{「](\w{2,}\.[a-z0-9=]{4,}) (.+?)[\}」]/g, '$[$1 $2]')// MFM記法の訂正
			.replaceAll(/\${2,}/g, '')// $が2つ以上続くのはミス
			.replaceAll(/\$\./g, '')// $.はたぶんミス
			.replaceAll(/\$\]/g, ']')// "$]"を訂正
			.replaceAll(/\\text\{(.+?)\}/ig, '$1')// 謎の\text{xxx}構文を削除
			.replaceAll(/。,+/ig, '。')// 。のあとの,連続について補正
			.replaceAll(/\$\[fg\.color=#([a-f0-9]{3,} .+?)\]/g, '$[fg.color=$1]')// fg.colorで#がついちゃうやつ
			.replaceAll(/\$\[fg\.color=([a-f0-9]{3,6}) [:;：；](.+?)\]/g, '$[fg.color=$1 $2]')// fg.colorで:がついちゃうやつ
			.replaceAll(/XXXXXXXXXXXX/g, '');
		return message;
	}

	@bindThis
	private async genImageByGemini(prompt: string): Promise<Buffer | null> {
		try {
			if (!config.geminiProApiKey) {
				this.log('Gemini API key not configured');
				return null;
			}

			this.log(`Calling Gemini Image API (${GEMINI_20_FLASH_PREVIEW_IMAGE_MODEL})...`);
			const requestForGeminiImage:any = {
				headers: {
					'x-goog-api-key': config.geminiProApiKey,
					'Content-Type': 'application/json'
				},
				json: {
					contents: [{
						parts: [
							{ text: prompt }
						]
					}]
				}
			};
			this.log('URL: ' + GEMINI_20_FLASH_PREVIEW_IMAGE_API + '\nOptions: ' + JSON.stringify(requestForGeminiImage, null, 2).trim());

			const response = await got.post(GEMINI_20_FLASH_PREVIEW_IMAGE_API, requestForGeminiImage);
			const data = response.body as any;
			const imageData = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

			if (!imageData) {
				this.log('No image data in response');
				return null;
			}

			// Base64データからBufferに変換
			const imageBuffer = Buffer.from(imageData, 'base64');
			// 画像にテキストを追加
			const finalImage = await this.addTextToImage(imageBuffer);
			return finalImage;
		} catch (err: unknown) {
			const errorMsg = err instanceof Error ? err.message : String(err);
			this.log(`Image generation error: ${errorMsg}`);
			if (err instanceof HTTPError) {
				// HTTPErrorの場合、レスポンスのボディを取得
				this.log(`HTTP Error: ${err.response.statusCode} ${err.response.statusMessage}`);
				// レスポンスのボディからエラーメッセージを取得
				if (err.response.body) {
					let responseText = err.response.body.toString();
					try {
						const errorData = JSON.parse(responseText);
						if (errorData.error && errorData.error.message) {
							responseText = errorData.error.message;
						}
					} catch (jsonErr) {
						this.log('Failed to parse error response as JSON');
					}
					this.log(`Response Body: ${responseText}`);
				}
			} else if (err instanceof Error) {
				this.log(`${err.name}\n${err.message}\n${err.stack}`);
			}
			return null;
		}
	}

	@bindThis
	private async addTextToImage(imageBuffer: Buffer): Promise<Buffer> {
		try {
			const { createCanvas, loadImage, registerFont } = await import('canvas');
			registerFont('./font.ttf', { family: 'CustomFont' });
			const image = await loadImage(imageBuffer);
			const width = image.width + 400;
			const height = image.height + 200;

			const canvas = createCanvas(width, height);
			const ctx = canvas.getContext('2d');
			// 背景色
			ctx.fillStyle = 'rgba(67, 67, 67, 0.95)';
			ctx.fillRect(0, 0, width, height);

			// 元画像を描画
			ctx.drawImage(image, 200, 100);

			// サーバー名とAI名を描画
			const serverName = new URL(config.host).hostname;
			const fontSize = 32;

			// アカウントをフェッチ
			const me:any = await (async () => {
				return await got.post(`${config.apiUrl}/i`, {
				json: {
					i: config.i
				}
			}).json()})();
			const aiName = me?.username || '藍';
			ctx.font = `bold ${fontSize}px CustomFont`;
			ctx.fillStyle = '#e0e4cc';
			ctx.textAlign = 'left';

			// サーバー名
			ctx.fillText(`Server: ${serverName}`, 20, 60);
			// AI名
			ctx.fillText(`Generated by: ${aiName}`, 20, height - 30);
			return canvas.toBuffer('image/png');
		} catch (err: unknown) {
			const errorMsg = err instanceof Error ? err.message : String(err);
			this.log(`Failed to add text to image: ${errorMsg}`);
			return imageBuffer;
		}
	}

	@bindThis
	private async timeoutCallback({id}) {
		this.log('timeoutCallback...');
		const exist = this.aichatHist?.findOne({
			postId: id
		});
		this.unsubscribeReply(id);
		if (exist != null) {
			this.aichatHist?.remove(exist);
		}
	}
}
