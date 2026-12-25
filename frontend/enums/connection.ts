// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/** Connector kinds supported in the new-connection wizard. */
export enum ConnectionType {
	DATABRICKS = 'databricks',
	POSTGRESQL = 'postgresql',
	MYSQL = 'mysql',
	ORACLE = 'oracle',
	SNOWFLAKE = 'snowflake',
	HEAVYDB = 'heavydb',
	KYUUBI = 'kyuubi',
	TRINO = 'trino',
	CLICKHOUSE = 'clickhouse',
	BIGQUERY = 'bigquery',
	FABRIC = 'fabric',
	ODBC = 'odbc',
}

export const connectionDisplayName: Record<ConnectionType, string> = {
	[ConnectionType.DATABRICKS]: 'Databricks',
	[ConnectionType.POSTGRESQL]: 'PostgreSQL',
	[ConnectionType.MYSQL]: 'MySQL',
	[ConnectionType.ORACLE]: 'Oracle',
	[ConnectionType.SNOWFLAKE]: 'Snowflake',
	[ConnectionType.HEAVYDB]: 'HeavyDB',
	[ConnectionType.KYUUBI]: 'Apache Kyuubi',
	[ConnectionType.TRINO]: 'Trino',
	[ConnectionType.CLICKHOUSE]: 'ClickHouse',
	[ConnectionType.BIGQUERY]: 'BigQuery',
	[ConnectionType.FABRIC]: 'Microsoft Fabric',
	[ConnectionType.ODBC]: 'ODBC',
};

export const isConnectionType = (value: string | null | undefined): value is ConnectionType =>
	typeof value === 'string' && (Object.values(ConnectionType) as string[]).includes(value);

export type ConnectionFieldKey =
	| 'host'
	| 'http_path'
	| 'port'
	| 'account'
	| 'warehouse'
	| 'user'
	| 'password'
	| 'private_key'
	| 'private_key_passphrase'
	| 'database'
	| 'protocol'
	| 'ssa_url'
	| 'truststore'
	| 'truststore_file'
	| 'truststore_password'
	| 'ssl_ca_file'
	| 'ssl_server_cert_dn'
	| 'schema'
	| 'http_scheme'
	| 'sso_federation'
	| 'auth_mode'
	| 'credentials_json'
	| 'project'
	| 'datasets'
	| 'location'
	| 'tenant_id'
	| 'dsn'
	| 'filedsn'
	| 'catalog'
	| 'driver'
	| 'attributes'
	| 'dialect'
	| 'token_auth'
	| 'include_query_history'
	| 'table_allow_regex'
	| 'table_deny_regex';

export type ConnectionFieldOption = {
	value: string;
	label: string;
};

export type ConnectionField = {
	key: ConnectionFieldKey;
	label: string;
	placeholder?: string;
	/** Initial value used for new connections when the user has not changed it. */
	defaultValue?: string;
	/** Render this field as a select instead of a free-form text input. */
	options?: ConnectionFieldOption[];
	/** Only show and require this field when another field has this value. */
	visibleWhen?: { key: ConnectionFieldKey; value: string };
	secret?: boolean;
	/** Optional fields are not required to enable Test/Create. */
	optional?: boolean;
	/** Sent with the connection test only; stripped before the connection is created. */
	testOnly?: boolean;
	/** Rendered as a checkbox and sent as a boolean rather than a string. */
	boolean?: boolean;
	/** Rendered as a textarea. Needed for pasted PEM keys, which span many lines. */
	multiline?: boolean;
	/** Rendered as a file picker; the value is the file's base64-encoded bytes. */
	file?: boolean;
	/** `accept` attribute for a file field. */
	fileAccept?: string;
	/** Helper text shown under the field. */
	hint?: string;
};

/**
 * Fields where supplying any one satisfies the requirement, so none of them can
 * be marked required on its own.
 *
 * Snowflake accounts that enforce MFA reject password sign-in for person users
 * and forbid passwords on service users, leaving a key pair as the only usable
 * credential. Accounts without that enforcement still take a password, so the
 * form has to accept either.
 */
export const CONNECTION_EITHER_FIELDS: Partial<Record<ConnectionType, ConnectionFieldKey[]>> = {
	[ConnectionType.SNOWFLAKE]: ['password', 'private_key'],
	// A connection names an ODBC data source, a file DSN or a driver; the backend rejects more than one.
	[ConnectionType.ODBC]: ['dsn', 'filedsn', 'driver'],
};

/** Form fields rendered per connector type. `database` is the connection identity. */
export const CONNECTION_FIELDS: Record<ConnectionType, ConnectionField[]> = {
	[ConnectionType.DATABRICKS]: [
		{
			key: 'host',
			label: '服务器主机名',
			placeholder: 'dbc-a1b2345c-d6e7.cloud.databricks.com',
		},
		{
			key: 'http_path',
			label: 'HTTP 路径',
			placeholder: '/sql/1.0/warehouses/a1b234c567d8e9fa',
		},
		{ key: 'password', label: '访问 Token', secret: true },
		{ key: 'database', label: '目录', placeholder: 'main' },
		{
			key: 'schema',
			label: '模式',
			placeholder: '留空则从列表中选择',
			hint: '仅采集此模式。测试连接会验证其是否存在，且模式选择步骤将被跳过。留空则改为从列表中挑选模式。',
			optional: true,
			testOnly: true,
		},
		{
			key: 'sso_federation',
			label: '以当前登录用户身份认证（SSO）',
			hint: '对话查询将以登录用户自己的 Databricks 权限运行，而不是使用上方的访问 Token。需要 Databricks 联邦策略信任您的 SSO 签发方。数据采集始终使用访问 Token。',
			optional: true,
			boolean: true,
		},
	],
	[ConnectionType.POSTGRESQL]: [
		{ key: 'host', label: '主机', placeholder: 'localhost' },
		{ key: 'port', label: '端口', placeholder: '5432' },
		{ key: 'user', label: '用户', placeholder: 'postgres' },
		{ key: 'password', label: '密码', secret: true },
		{ key: 'database', label: '数据库', placeholder: 'my_database' },
	],
	[ConnectionType.MYSQL]: [
		{ key: 'host', label: '主机', placeholder: 'localhost' },
		{ key: 'port', label: '端口', placeholder: '3306', optional: true },
		{ key: 'user', label: '用户', placeholder: 'root' },
		{ key: 'password', label: '密码', secret: true },
		{ key: 'database', label: '数据库', placeholder: 'my_database' },
	],
	[ConnectionType.ORACLE]: [
		{ key: 'host', label: '主机', placeholder: 'localhost' },
		{ key: 'port', label: '端口', placeholder: '1521', optional: true },
		{
			key: 'user',
			label: '用户',
			placeholder: 'hr',
			hint: '默认仅采集该用户自己的模式，除非您在下一步中选择其他模式。',
		},
		{ key: 'password', label: '密码', secret: true },
		{
			key: 'database',
			label: '服务名称',
			placeholder: 'FREEPDB1',
			hint: '数据库或可插拔数据库的服务名称，而非 SID。需要 Oracle Database 12.1 或更高版本。',
		},
		{
			key: 'protocol',
			label: '协议',
			placeholder: 'tcp',
			optional: true,
			hint: '设置为 tcps 可通过 TLS 连接。系统始终会验证服务器证书；TLS 连接若未通过验证将直接失败，而不会回退到 tcp。',
		},
		{
			key: 'ssl_ca_file',
			label: 'CA 证书（PEM 或 DER）',
			file: true,
			fileAccept: '.pem,.crt,.cer,.der',
			optional: true,
			hint: '仅在使用 tcps 时生效。当服务器证书不是由公共受信 CA 签发时，上传签发它的 CA。留空则使用系统信任库。',
		},
		{
			key: 'ssl_server_cert_dn',
			label: '服务器证书 DN',
			placeholder: 'CN=db.example.com,O=Example',
			optional: true,
			hint: '仅在使用 tcps 且证书中未包含您所连接的主机名时填写。此时证书主题必须与该 DN 完全匹配。',
		},
	],
	[ConnectionType.SNOWFLAKE]: [
		{ key: 'account', label: '账户', placeholder: 'xy12345.us-east-1' },
		{ key: 'warehouse', label: '仓库', placeholder: 'COMPUTE_WH' },
		{ key: 'user', label: '用户' },
		{
			key: 'password',
			label: '密码',
			secret: true,
			optional: true,
			hint: '如果账户启用了 MFA（会阻止无人值守服务使用密码登录），请留空并在下方粘贴私钥。',
		},
		{
			key: 'private_key',
			label: '私钥（PEM）',
			placeholder: '-----BEGIN PRIVATE KEY-----',
			secret: true,
			optional: true,
			multiline: true,
			hint: '密钥对认证。粘贴在 Snowflake 用户上注册的完整 PEM 私钥。用于代替密码。',
		},
		{
			key: 'private_key_passphrase',
			label: '私钥口令',
			secret: true,
			optional: true,
			hint: '仅当上方私钥已加密时才需要。',
		},
		{ key: 'database', label: '数据库', placeholder: 'MY_DATABASE' },
	],
	[ConnectionType.HEAVYDB]: [
		{ key: 'host', label: '主机', placeholder: 'localhost' },
		{ key: 'port', label: '端口', placeholder: '6274', optional: true },
		{ key: 'user', label: '用户', placeholder: 'admin' },
		{ key: 'password', label: '密码', secret: true },
		{ key: 'database', label: '数据库', placeholder: 'heavyai' },
		{ key: 'protocol', label: '协议', placeholder: 'binary', optional: true },
	],
	[ConnectionType.KYUUBI]: [
		{ key: 'host', label: '主机' },
		{ key: 'port', label: '端口', optional: true },
		{
			key: 'user',
			label: '生成 Token 的客户端 ID',
			hint: '服务账户对应的 SSA 客户端 ID；若使用粘贴的 Token，则为您的账户名。',
		},
		{
			key: 'password',
			label: '生成 Token 的客户端密钥',
			secret: true,
			hint: '当下方设置了 Token URL 时为 SSA 客户端密钥，否则为从数据平台个人资料页复制的 JWT。',
		},
		{
			key: 'ssa_url',
			label: '生成 Token 的 URL',
			optional: true,
			hint: '启用服务账户认证。Token 每小时过期，此项让连接器可以持续生成新的 Token，而不会在一小时后失败。',
		},
		{ key: 'database', label: '目录' },
		{
			key: 'truststore_file',
			label: '信任库（JKS）',
			file: true,
			fileAccept: '.jks,.keystore,.truststore',
			optional: true,
			hint: '上传 CA 信任库。当服务器不信任内部 CA 时需要。',
		},
		{
			key: 'truststore_password',
			label: '信任库密码',
			secret: true,
			optional: true,
		},
	],
	[ConnectionType.TRINO]: [
		{ key: 'host', label: '主机', placeholder: 'trino.example.com' },
		{ key: 'port', label: '端口', placeholder: '8080', optional: true },
		{
			key: 'user',
			label: '用户',
			placeholder: 'analyst',
			hint: '在未启用认证的集群上，这只是 Trino 为查询记录的身份标识。',
		},
		{
			key: 'password',
			label: '密码',
			secret: true,
			optional: true,
			hint: '未启用认证的集群请留空。填写密码会将连接切换为 HTTPS——Trino 要求先使用 HTTPS 才接受密码。',
		},
		{ key: 'database', label: '目录', placeholder: 'hive' },
		{
			key: 'schema',
			label: '模式',
			placeholder: '留空则从列表中选择',
			hint: '仅采集此模式。留空则改为从列表中挑选模式。',
			optional: true,
		},
	],
	[ConnectionType.CLICKHOUSE]: [
		{
			key: 'host',
			label: '主机',
			placeholder: 'clickhouse.example.com',
			hint: '粘贴的 ClickHouse Cloud 端点可能包含 https://；该协议将被保留为传输方式。',
		},
		{
			key: 'port',
			label: '端口',
			placeholder: '8123',
			optional: true,
			hint: 'HTTP 接口：默认 8123，ClickHouse Cloud 上为 8443。',
		},
		{
			key: 'user',
			label: '用户',
			placeholder: 'default',
			optional: true,
			hint: '留空则以服务器默认用户连接。',
		},
		{ key: 'password', label: '密码', secret: true, optional: true },
		{
			key: 'database',
			label: '数据库',
			placeholder: 'analytics',
			hint: 'ClickHouse 在数据库之下没有模式，因此一个连接对应一个数据库。第二个数据库请再建一个连接。',
		},
		{
			key: 'http_scheme',
			label: '协议',
			placeholder: 'http',
			optional: true,
			hint: '留空则根据端口推断：443 和 8443 为 https，其余为 http。若 TLS 监听在其他端口，请显式设置为 https——与 Trino 不同，此处仅填写密码不会启用 TLS。',
		},
	],
	[ConnectionType.BIGQUERY]: [
		{
			key: 'database',
			label: '连接名称',
			placeholder: 'austin',
			hint: '用于标识和路由此连接的唯一名称。',
		},
		{
			key: 'project',
			label: '计费项目',
			placeholder: 'my-gcp-project',
			hint: '为 BigQuery 查询计费的 Google Cloud 项目。',
		},
		{
			key: 'auth_mode',
			label: '认证方式',
			defaultValue: 'service_account',
			options: [
				{ value: 'service_account', label: '服务账户密钥' },
				{ value: 'adc', label: '应用默认凭据（ADC）' },
			],
			hint: 'ADC 使用后端进程、容器或 Pod 的身份——而非浏览器用户的身份。',
		},
		{
			key: 'credentials_json',
			label: '服务账户 JSON',
			placeholder: '{\n  "type": "service_account",\n  ...\n}',
			secret: true,
			multiline: true,
			visibleWhen: { key: 'auth_mode', value: 'service_account' },
			hint: '粘贴专用服务账户的完整 JSON 密钥。',
		},
		{
			key: 'datasets',
			label: '数据集',
			placeholder: 'bigquery-public-data.austin_311\nbigquery-public-data.austin_crime',
			multiline: true,
			hint: '每行一个完整的 project.dataset。也接受用逗号分隔。',
		},
		{
			key: 'location',
			label: '位置',
			placeholder: 'US',
			optional: true,
			hint: '可选的 BigQuery 处理位置，例如 US 或 EU。',
		},
	],
	[ConnectionType.FABRIC]: [
		{
			key: 'host',
			label: 'SQL 端点',
			placeholder: '<workspace>.datawarehouse.fabric.microsoft.com',
			hint: '来自 warehouse 或 lakehouse 设置的 SQL 连接字符串。使用 TLS。',
		},
		{
			key: 'port',
			label: '端口',
			placeholder: '1433',
			optional: true,
			hint: '留空则使用 SQL 端点中的端口；若端点未指定则为 1433。',
		},
		{
			key: 'user',
			label: '客户端 ID',
			hint: '对该工作区具有 Viewer 角色的 Entra ID 服务主体的应用程序（客户端）ID。',
		},
		{ key: 'password', label: '客户端密钥', secret: true },
		{
			key: 'database',
			label: 'Warehouse 或 Lakehouse',
			placeholder: 'sales_warehouse',
		},
		{
			key: 'tenant_id',
			label: '租户 ID',
			visibleWhen: { key: 'token_auth', value: 'true' },
			hint: 'Entra ID 目录（租户）ID。仅在进程内获取 Token 时需要。',
		},
		{
			key: 'token_auth',
			label: '在进程内获取 Entra Token',
			defaultValue: 'true',
			optional: true,
			boolean: true,
			hint: '使用 azure-identity 获取访问 Token 并传给驱动，而不是让 ODBC 驱动以服务主体身份登录。',
		},
		{
			key: 'include_query_history',
			label: '采集查询历史',
			optional: true,
			boolean: true,
			hint: '默认关闭。Query Insights 可能包含其他用户的 SQL 和敏感字面值，这些内容会存入目录并用于嵌入向量。模式和表过滤器不会限制该历史记录。',
		},
		{
			key: 'schema',
			label: '模式',
			placeholder: '留空则从列表中选择',
			hint: '仅采集此模式。留空则改为从列表中挑选模式。',
			optional: true,
		},
	],
	[ConnectionType.ODBC]: [
		{
			key: 'database',
			label: '连接名称',
			placeholder: 'local_virtuoso',
			hint: '用于标识和路由此连接的唯一名称。任何 ODBC 驱动均可：表、列、键和 SQL 方言都会从驱动本身读取。',
		},
		{
			key: 'dsn',
			label: '数据源名称（DSN）',
			placeholder: 'LocalVirtuoso',
			hint: '在运行后端的机器上通过 ODBC 管理器（odbc.ini）配置的用户 DSN 或系统 DSN。DSN、文件 DSN 或驱动三者填其一。',
			optional: true,
		},
		{
			key: 'filedsn',
			label: '文件 DSN',
			placeholder: '/path/to/source.dsn',
			hint: '运行后端的机器上 .dsn 文件的路径。并非所有驱动管理器都支持文件 DSN。',
			optional: true,
		},
		{
			key: 'driver',
			label: '驱动',
			placeholder: 'OpenLink Virtuoso ODBC Driver (Unicode)',
			hint: '已安装的 ODBC 驱动名称，用于无 DSN 连接。请与下方的属性配合使用。',
			optional: true,
		},
		{
			key: 'attributes',
			label: '驱动属性',
			placeholder: 'Server=db.example.com\nPort=1111\nDatabase=Demo',
			multiline: true,
			optional: true,
			hint: '每行一个 KEY=VALUE，按原样传给驱动；关键字因驱动而异。密码请填在下方字段，不要写在这里。',
		},
		{
			key: 'catalog',
			label: '目录（Qualifier）',
			placeholder: '留空则使用驱动的默认值',
			optional: true,
			hint: '一个连接对应一个目录，寻址方式为 catalog.schema.table。拥有多个目录的引擎（如 Virtuoso 的 qualifier）需要每个目录各建一个连接。模式名在不同目录间会重复，目录正是区分它们的关键。',
		},
		{
			key: 'schema',
			label: '模式',
			placeholder: '留空则从列表中选择',
			optional: true,
			hint: '仅采集此模式。留空则改为从列表中挑选模式。',
		},
		{ key: 'user', label: '用户', optional: true },
		{ key: 'password', label: '密码', secret: true, optional: true },
		{
			key: 'dialect',
			label: 'SQL 方言',
			placeholder: '留空则从驱动检测',
			optional: true,
			hint: 'sqlglot 方言名，例如 postgres、mysql、tsql 或 oracle。仅当驱动报告的引擎无法识别时才需覆盖。',
		},
	],
};

/**
 * Fields offered for every connector, appended after the type-specific ones.
 *
 * Kept separate rather than copied into every list: they are enforced
 * centrally at catalog extraction (`auto_ontology/catalog/table_filter.py`), so
 * every connector honours them identically and none may drift.
 */
export const COMMON_CONNECTION_FIELDS: ConnectionField[] = [
	{
		key: 'table_allow_regex',
		label: '表白名单（正则）',
		placeholder: '留空则采集所有表',
		optional: true,
		hint: '仅采集名称匹配的表。未锚定且区分大小写，因此 "fact_" 会匹配 "fact_sales"；用 ^ 和 $ 锚定可精确匹配表名。',
	},
	{
		key: 'table_deny_regex',
		label: '表黑名单（正则）',
		placeholder: '留空则不排除任何表',
		optional: true,
		hint: '跳过名称匹配的表，即使它们同时匹配白名单。用于仓库中列出但实际无法读取的关系，例如损坏的 Distributed 表或 Kafka 队列。',
	},
];

/** Form fields for a connector: its own, plus the ones shared by all of them. */
export const connectionFieldsFor = (type: ConnectionType): ConnectionField[] => [
	...CONNECTION_FIELDS[type],
	...COMMON_CONNECTION_FIELDS,
];

export const connectionFieldIsVisible = (
	type: ConnectionType,
	field: ConnectionField,
	values: Partial<Record<ConnectionFieldKey, string>>,
): boolean =>
	field.visibleWhen == null ||
	(values[field.visibleWhen.key] ??
		CONNECTION_FIELDS[type].find((candidate) => candidate.key === field.visibleWhen?.key)
			?.defaultValue ??
		'') === field.visibleWhen.value;
