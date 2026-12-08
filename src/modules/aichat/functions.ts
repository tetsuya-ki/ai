// Function calling definitions for aichat module

export type FunctionParameter = {
	type: string;
	format?: string;
	description: string;
	required?: boolean;
	minimum?: number;
	maximum?: number;
	enum?: string[];
	default?: any;
	items?: any;
};

export type FunctionSchema = {
	name: string;
	description: string;
	parameters: {
		type: string;
		properties: Record<string, FunctionParameter>;
		required: string[];
	};
	responseFields?: string[];
};

export const AVAILABLE_FUNCTIONS: FunctionSchema[] = [
	{
		name: 'users_notes',
		description: 'ユーザーの投稿一覧を取得します',
		parameters: {
			type: 'object',
			properties: {
				userId: {
					type: 'string',
					format: 'misskey:id',
					description: 'ユーザーID'
				},
				limit: {
					type: 'integer',
					description: '取得する投稿数',
					minimum: 1,
					maximum: 100,
					default: 10
				},
				sinceDate: {
					type: 'integer',
					description: '指定した日時以降の投稿を取得'
				},
				sinceId: {
					type: 'string',
					format: 'misskey:id',
					description: '指定した投稿以降の投稿を取得'
				},
				untilDate: {
					type: 'integer',
					description: '指定した日時以前の投稿を取得'
				},
				untilId: {
					type: 'string',
					format: 'misskey:id',
					description: '指定した投稿以前の投稿を取得'
				},
				withChannelNotes: {
					type: 'boolean',
					description: 'チャンネルの投稿を含める',
					default: false
				},
				withFiles: {
					type: 'boolean',
					description: 'ファイルを含む投稿のみ取得',
					default: false
				},
				withRenotes: {
					type: 'boolean',
					description: 'リノートを含める',
					default: true
				},
				withReplies: {
					type: 'boolean',
					description: 'リプライを含める',
					default: false
				}
			},
			required: ['userId']
		},
		responseFields: ['text']
	},
	{
		name: 'notes_local_timeline',
		description: 'ローカルタイムラインの投稿一覧を取得します',
		parameters: {
			type: 'object',
			properties: {
				limit: {
					type: 'integer',
					description: '取得する投稿数',
					minimum: 1,
					maximum: 100,
					default: 10
				},
				sinceDate: {
					type: 'integer',
					description: '指定した日時以降の投稿を取得'
				},
				sinceId: {
					type: 'string',
					format: 'misskey:id',
					description: '指定した投稿以降の投稿を取得'
				},
				untilDate: {
					type: 'integer',
					description: '指定した日時以前の投稿を取得'
				},
				untilId: {
					type: 'string',
					format: 'misskey:id',
					description: '指定した投稿以前の投稿を取得'
				},
				withFiles: {
					type: 'boolean',
					description: 'ファイルを含む投稿のみ取得',
					default: false
				},
				withRenotes: {
					type: 'boolean',
					description: 'リノートを含める',
					default: true
				},
				withReplies: {
					type: 'boolean',
					description: 'リプライを含める',
					default: false
				}
			},
			required: []
		},
		responseFields: ['text', 'user.name']
	},
	{
		name: 'users_search',
		description: 'ユーザー名や表示名からユーザーを検索します',
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description: 'ユーザー名または表示名の検索語'
				},
				limit: {
					type: 'integer',
					description: '取得するユーザー数（最大20）',
					minimum: 1,
					maximum: 20,
					default: 10
				},
				offset: {
					type: 'integer',
					description: '検索結果の開始位置',
					minimum: 0,
					default: 0
				},
				origin: {
					type: 'string',
					description: '検索対象（local、remote、combined）',
					default: 'combined',
					enum: ['local', 'remote', 'combined']
				},
				detail: {
					type: 'boolean',
					description: '詳細なユーザー情報を取得',
					default: true
				}
			},
			required: ['query']
		},
		responseFields: ['id', 'username', 'name', 'host', 'description']
	},
	{
		name: 'notes_search',
		description: 'キーワードや期間を指定して投稿を検索します',
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description: '投稿本文の検索語'
				},
				limit: {
					type: 'integer',
					description: '取得する投稿数（最大20）',
					minimum: 1,
					maximum: 20,
					default: 10
				},
				offset: {
					type: 'integer',
					description: '検索結果の開始位置',
					minimum: 0,
					default: 0
				},
				sinceDate: {
					type: 'integer',
					description: '指定したUNIX時刻（ミリ秒）以降の投稿'
				},
				untilDate: {
					type: 'integer',
					description: '指定したUNIX時刻（ミリ秒）以前の投稿'
				},
				sinceId: {
					type: 'string',
					format: 'misskey:id',
					description: 'この投稿IDより新しい投稿'
				},
				untilId: {
					type: 'string',
					format: 'misskey:id',
					description: 'この投稿IDより古い投稿'
				},
				rangeStartAt: {
					type: 'integer',
					description: '検索期間の開始UNIX時刻（ミリ秒）'
				},
				rangeEndAt: {
					type: 'integer',
					description: '検索期間の終了UNIX時刻（ミリ秒）'
				},
				host: {
					type: 'string',
					description: '検索するホスト。ローカルは .'
				},
				userId: {
					type: 'string',
					format: 'misskey:id',
					description: '指定ユーザーの投稿だけを検索'
				},
				channelId: {
					type: 'string',
					format: 'misskey:id',
					description: '指定チャンネルの投稿だけを検索'
				}
			},
			required: ['query']
		},
		responseFields: ['id', 'createdAt', 'text', 'visibility', 'user.name', 'user.username', 'user.host', 'replyId']
	},
	{
		name: 'channels_search',
		description: '名前や説明からチャンネルを検索します',
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description: 'チャンネル名または説明の検索語'
				},
				type: {
					type: 'string',
					description: 'nameAndDescriptionまたはnameOnly',
					enum: ['nameAndDescription', 'nameOnly'],
					default: 'nameAndDescription'
				},
				limit: {
					type: 'integer',
					description: '取得するチャンネル数（最大20）',
					minimum: 1,
					maximum: 20,
					default: 10
				}
			},
			required: ['query']
		},
		responseFields: ['id', 'name', 'description']
	},
	{
		name: 'channels_timeline',
		description: 'チャンネルの投稿一覧を取得します',
		parameters: {
			type: 'object',
			properties: {
				channelId: {
					type: 'string',
					format: 'misskey:id',
					description: 'チャンネルID'
				},
				limit: {
					type: 'integer',
					description: '取得する投稿数（最大20）',
					minimum: 1,
					maximum: 20,
					default: 10
				},
				sinceDate: {
					type: 'integer',
					description: '指定したUNIX時刻（ミリ秒）以降の投稿'
				},
				untilDate: {
					type: 'integer',
					description: '指定したUNIX時刻（ミリ秒）以前の投稿'
				},
				sinceId: {
					type: 'string',
					format: 'misskey:id',
					description: 'この投稿IDより新しい投稿'
				},
				untilId: {
					type: 'string',
					format: 'misskey:id',
					description: 'この投稿IDより古い投稿'
				},
				allowPartial: {
					type: 'boolean',
					description: '部分的な結果を許可',
					default: false
				}
			},
			required: ['channelId']
		},
		responseFields: ['id', 'createdAt', 'text', 'visibility', 'user.name', 'user.username', 'user.host', 'replyId']
	},
	{
		name: 'notes_conversation',
		description: '投稿のスレッド（親投稿から返信まで）を取得します',
		parameters: {
			type: 'object',
			properties: {
				noteId: {
					type: 'string',
					format: 'misskey:id',
					description: '投稿ID'
				},
				limit: {
					type: 'integer',
					description: '取得する投稿数（最大20）',
					minimum: 1,
					maximum: 20,
					default: 10
				},
				offset: {
					type: 'integer',
					description: '取得開始位置',
					minimum: 0,
					default: 0
				}
			},
			required: ['noteId']
		},
		responseFields: ['id', 'createdAt', 'text', 'visibility', 'user.name', 'user.username', 'user.host', 'replyId']
	},
	{
		name: 'notes_children',
		description: '投稿への返信一覧を取得します',
		parameters: {
			type: 'object',
			properties: {
				noteId: {
					type: 'string',
					format: 'misskey:id',
					description: '返信元の投稿ID'
				},
				limit: {
					type: 'integer',
					description: '取得する返信数（最大20）',
					minimum: 1,
					maximum: 20,
					default: 10
				},
				sinceDate: {
					type: 'integer',
					description: '指定したUNIX時刻（ミリ秒）以降の返信'
				},
				untilDate: {
					type: 'integer',
					description: '指定したUNIX時刻（ミリ秒）以前の返信'
				},
				sinceId: {
					type: 'string',
					format: 'misskey:id',
					description: 'この投稿IDより新しい返信'
				},
				untilId: {
					type: 'string',
					format: 'misskey:id',
					description: 'この投稿IDより古い返信'
				}
			},
			required: ['noteId']
		},
		responseFields: ['id', 'createdAt', 'text', 'visibility', 'user.name', 'user.username', 'user.host', 'replyId']
	}
];

// Function schema for Gemini API
export function getGeminiFunctionSchema() {
	return AVAILABLE_FUNCTIONS.map(func => ({
		name: func.name,
		description: func.description,
		parameters: {
			type: func.parameters.type,
			properties: func.parameters.properties,
			required: func.parameters.required
		}
	}));
}

export function getOpenAIFunctionSchema() {
	return AVAILABLE_FUNCTIONS.map(func => ({
		type: 'function',
		function: {
			name: func.name,
			description: func.description,
			parameters: {
				type: func.parameters.type,
				properties: func.parameters.properties,
				required: func.parameters.required
			}
		}
	}));
}
