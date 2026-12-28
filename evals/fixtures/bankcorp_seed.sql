-- bankcorp: 对公营销场景演示库（确定性种子）
\set ON_ERROR_STOP on
SELECT setseed(0.2026);

CREATE SCHEMA IF NOT EXISTS corp;

-- ============ 表结构 ============
CREATE TABLE corp.branches (
  branch_id        smallint PRIMARY KEY,
  branch_name      text NOT NULL UNIQUE,
  city             text NOT NULL,
  established_date date NOT NULL
);
COMMENT ON TABLE corp.branches IS '支行/分部信息，对公业务的机构维度';
COMMENT ON COLUMN corp.branches.branch_name IS '支行名称，如 上海分行对公业务部';

CREATE TABLE corp.industries (
  industry_code smallint PRIMARY KEY,
  industry_name text NOT NULL UNIQUE
);
COMMENT ON TABLE corp.industries IS '对公客户行业分类（国标大类简表）';

CREATE TABLE corp.relationship_managers (
  rm_id     smallint PRIMARY KEY,
  rm_name   text NOT NULL,
  branch_id smallint NOT NULL REFERENCES corp.branches(branch_id),
  level     text NOT NULL CHECK (level IN ('初级','中级','高级')),
  hire_date date NOT NULL
);
COMMENT ON TABLE corp.relationship_managers IS '对公客户经理，隶属于支行';
COMMENT ON COLUMN corp.relationship_managers.level IS '客户经理职级：初级/中级/高级';

CREATE TABLE corp.customers (
  customer_id      integer PRIMARY KEY,
  customer_name    text NOT NULL UNIQUE,
  industry_code    smallint NOT NULL REFERENCES corp.industries(industry_code),
  branch_id        smallint NOT NULL REFERENCES corp.branches(branch_id),
  rm_id            smallint NOT NULL REFERENCES corp.relationship_managers(rm_id),
  customer_scale   text NOT NULL CHECK (customer_scale IN ('大型','中型','小型','微型')),
  credit_rating    text NOT NULL CHECK (credit_rating IN ('AAA','AA','A','BBB','BB')),
  register_capital numeric(18,2) NOT NULL,
  open_date        date NOT NULL,
  city             text NOT NULL,
  is_active        boolean NOT NULL DEFAULT true
);
COMMENT ON TABLE corp.customers IS '对公客户主表：企业客户的基础档案，含规模分层、信用评级、归属支行与客户经理';
COMMENT ON COLUMN corp.customers.customer_scale IS '客户规模分层：大型/中型/小型/微型（工信部划型）';
COMMENT ON COLUMN corp.customers.credit_rating IS '行内信用评级：AAA 最优，BB 最弱';
COMMENT ON COLUMN corp.customers.is_active IS '是否为有效户（销户/久悬为 false）';

CREATE TABLE corp.products (
  product_id   smallint PRIMARY KEY,
  product_name text NOT NULL UNIQUE,
  product_type text NOT NULL CHECK (product_type IN ('授信','存款','中间业务')),
  rate_base    numeric(6,4) NOT NULL
);
COMMENT ON TABLE corp.products IS '对公产品目录：贷款、票据、供应链金融、现金管理等';
COMMENT ON COLUMN corp.products.rate_base IS '基准年化利率/费率';

CREATE TABLE corp.deposits (
  deposit_id     bigserial PRIMARY KEY,
  customer_id    integer NOT NULL REFERENCES corp.customers(customer_id),
  snapshot_month date NOT NULL,
  deposit_type   text NOT NULL CHECK (deposit_type IN ('活期','定期','协定')),
  balance        numeric(18,2) NOT NULL,
  currency       text NOT NULL DEFAULT 'CNY'
);
COMMENT ON TABLE corp.deposits IS '对公存款月末余额快照：每客户每月一行，2026 年 1-12 月';
COMMENT ON COLUMN corp.deposits.snapshot_month IS '快照月份（当月 1 日）';
COMMENT ON COLUMN corp.deposits.balance IS '存款余额（元）';
CREATE INDEX deposits_customer_month ON corp.deposits (customer_id, snapshot_month);

CREATE TABLE corp.credit_facilities (
  facility_id     integer PRIMARY KEY,
  customer_id     integer NOT NULL REFERENCES corp.customers(customer_id),
  product_id      smallint NOT NULL REFERENCES corp.products(product_id),
  approved_amount numeric(18,2) NOT NULL,
  used_amount     numeric(18,2) NOT NULL,
  interest_rate   numeric(6,4) NOT NULL,
  start_date      date NOT NULL,
  end_date        date NOT NULL,
  status          text NOT NULL CHECK (status IN ('生效','到期','冻结'))
);
COMMENT ON TABLE corp.credit_facilities IS '授信额度台账：客户×产品维度，含核定额度、已用额度（授信使用率=used/approved）';
COMMENT ON COLUMN corp.credit_facilities.status IS '额度状态：生效/到期/冻结';

CREATE TABLE corp.loan_drawdowns (
  drawdown_id   integer PRIMARY KEY,
  facility_id   integer NOT NULL REFERENCES corp.credit_facilities(facility_id),
  drawdown_date date NOT NULL,
  amount        numeric(18,2) NOT NULL,
  term_months   smallint NOT NULL,
  status        text NOT NULL CHECK (status IN ('正常','逾期','结清'))
);
COMMENT ON TABLE corp.loan_drawdowns IS '贷款借据（放款明细）：逾期口径以 status=逾期 计';

CREATE TABLE corp.transactions (
  txn_id            bigserial PRIMARY KEY,
  customer_id       integer NOT NULL REFERENCES corp.customers(customer_id),
  txn_date          date NOT NULL,
  amount            numeric(18,2) NOT NULL,
  direction         text NOT NULL CHECK (direction IN ('收','付')),
  channel           text NOT NULL CHECK (channel IN ('柜面','网银','票据','聚合支付')),
  counterparty_name text
);
COMMENT ON TABLE corp.transactions IS '对公结算交易流水（2026-10-01 至 2026-12-27）';
COMMENT ON COLUMN corp.transactions.direction IS '资金方向：收=入账，付=出账';
CREATE INDEX transactions_customer_date ON corp.transactions (customer_id, txn_date);

CREATE TABLE corp.campaigns (
  campaign_id     smallint PRIMARY KEY,
  campaign_name   text NOT NULL UNIQUE,
  campaign_type   text NOT NULL CHECK (campaign_type IN ('获客','活客','留客','交叉销售')),
  target_segment  text NOT NULL,
  start_date      date NOT NULL,
  end_date        date NOT NULL,
  budget          numeric(18,2) NOT NULL,
  owner_branch_id smallint REFERENCES corp.branches(branch_id)
);
COMMENT ON TABLE corp.campaigns IS '对公营销活动：按获客/活客/留客/交叉销售分类';

CREATE TABLE corp.campaign_responses (
  response_id          integer PRIMARY KEY,
  campaign_id          smallint NOT NULL REFERENCES corp.campaigns(campaign_id),
  customer_id          integer NOT NULL REFERENCES corp.customers(customer_id),
  contact_date         date NOT NULL,
  channel              text NOT NULL CHECK (channel IN ('电话','拜访','短信','线上沙龙')),
  responded            boolean NOT NULL,
  converted            boolean NOT NULL,
  converted_product_id smallint REFERENCES corp.products(product_id),
  UNIQUE (campaign_id, customer_id)
);
COMMENT ON TABLE corp.campaign_responses IS '营销活动触达与转化明细：响应率=responded 占比，转化率=converted 占比';

-- ============ 种子数据 ============
INSERT INTO corp.branches (branch_id, branch_name, city, established_date) VALUES
 (1,'总行营业部','上海','2005-03-18'),
 (2,'上海分行对公业务部','上海','2006-06-01'),
 (3,'深圳分行对公业务部','深圳','2007-09-12'),
 (4,'北京分行对公业务部','北京','2006-11-20'),
 (5,'广州分行对公业务部','广州','2008-04-15'),
 (6,'杭州分行对公业务部','杭州','2009-08-08'),
 (7,'成都分行对公业务部','成都','2010-05-18'),
 (8,'武汉分行对公业务部','武汉','2011-03-28'),
 (9,'南京分行对公业务部','南京','2012-07-06'),
 (10,'苏州分行对公业务部','苏州','2013-09-16'),
 (11,'天津分行对公业务部','天津','2014-04-22'),
 (12,'重庆分行对公业务部','重庆','2015-06-30');

INSERT INTO corp.industries (industry_code, industry_name) VALUES
 (1,'制造业'),(2,'批发零售'),(3,'建筑工程'),(4,'信息技术'),(5,'房地产'),
 (6,'交通运输'),(7,'金融'),(8,'医疗'),(9,'能源化工'),(10,'农业');

INSERT INTO corp.relationship_managers (rm_id, rm_name, branch_id, level, hire_date)
SELECT g::smallint,
       (ARRAY['王','李','张','刘','陈','杨','黄','赵','周','吴','徐','孙'])[1+(g%12)]
    || (ARRAY['志强','丽华','建国','晓明','海燕','俊杰','秀英','国庆','玉兰','建军','婷','磊'])[1+((g*5)%12)],
       ((g-1)%12)+1,
       (ARRAY['初级','中级','高级'])[1+(g%3)],
       DATE '2012-01-01' + ((g*37)%4000)
FROM generate_series(1,48) g;

INSERT INTO corp.products (product_id, product_name, product_type, rate_base) VALUES
 (1,'流动资金贷款','授信',0.0345),
 (2,'固定资产贷款','授信',0.0395),
 (3,'银行承兑汇票','授信',0.0280),
 (4,'履约保函','中间业务',0.0150),
 (5,'供应链金融','授信',0.0365),
 (6,'单位大额存单','存款',0.0265),
 (7,'现金管理','中间业务',0.0080),
 (8,'跨境贸易融资','授信',0.0415);

-- 客户 400 户：行业按段分布；规模 id%10=0 大型（含 350..400 六户无授信 → 交叉销售钩子）
INSERT INTO corp.customers
SELECT id,
       (ARRAY['华夏','中联','恒通','瑞盛','金宇','东方','北辰','南光','汇金','天元','宏图','九鼎','长风','泰岳','润泽','启迪'])[1+(id%16)]
    || (ARRAY['精密制造','科技','贸易','建设工程','新材料','药业','物流','能源','智能装备','食品','环保','数字'])[1+((id/16)%12)]
    || (ARRAY['有限公司','集团有限公司','股份有限公司','控股有限公司'])[1+((id/192)%4)],
       CASE WHEN id<=90 THEN 1 WHEN id<=160 THEN 2 WHEN id<=200 THEN 3 WHEN id<=245 THEN 4
            WHEN id<=270 THEN 5 WHEN id<=305 THEN 6 WHEN id<=320 THEN 7 WHEN id<=345 THEN 8
            WHEN id<=375 THEN 9 ELSE 10 END,
       ((id-1)%12)+1,
       ((id-1)%12)+1 + 12*((id/12)%4),
       CASE WHEN id%10=0 THEN '大型' WHEN id%10 IN (1,2,3) THEN '中型'
            WHEN id%10 IN (4,5,6) THEN '小型' ELSE '微型' END,
       (ARRAY['AAA','AA','A','BBB','BB'])[1+(id%5)],
       CASE WHEN id%10=0 THEN round((100000000+(id%7)*50000000)::numeric,2)
            ELSE round((5000000+(id%13)*3000000)::numeric,2) END,
       DATE '2015-01-01' + LEAST((id*13)%4200, 4200),
       (SELECT city FROM corp.branches b WHERE b.branch_id=((id-1)%12)+1),
       (id%50)<>7
FROM generate_series(1,400) id;

-- 存款月末快照 2026-01..2026-12（make_date 精确月初）；
-- 制造业 id%4=3 且 id<90 的 15 户 10/11/12 月按 0.85/0.75/0.62 递减（流失钩子）
INSERT INTO corp.deposits (customer_id, snapshot_month, deposit_type, balance)
SELECT c.customer_id,
       m.month,
       (ARRAY['活期','定期','协定'])[1+(c.customer_id%3)],
       round((CASE WHEN c.customer_scale='大型' THEN 600000000+(c.customer_id%7)*200000000
                   WHEN c.customer_scale='中型' THEN 50000000+(c.customer_id%11)*40000000
                   WHEN c.customer_scale='小型' THEN 5000000+(c.customer_id%13)*3500000
                   ELSE 500000+(c.customer_id%17)*300000 END)
             * (1 + (((c.customer_id*31 + m.mi*17) % 9) - 4) / 100.0)
             * (CASE WHEN c.industry_code=1 AND c.customer_id%4=3 AND c.customer_id<90
                     THEN CASE m.mi WHEN 10 THEN 0.85 WHEN 11 THEN 0.75 WHEN 12 THEN 0.62 ELSE 1 END
                     ELSE 1 END)::numeric, 2)
FROM corp.customers c
CROSS JOIN LATERAL (
  SELECT make_date(2026, g, 1) AS month, g AS mi FROM generate_series(1,12) g
) m;

-- 授信：客户 1..340（奇数 2 笔、偶数 1 笔 → 510 笔）；341..400 无授信
INSERT INTO corp.credit_facilities (facility_id, customer_id, product_id, approved_amount, used_amount, interest_rate, start_date, end_date, status)
SELECT s.seq,
       s.customer_id,
       1+(s.seq%5),
       round(s.approved::numeric,2),
       round((s.approved * (0.05 + ((s.customer_id*7+s.seq*13)%90)/100.0))::numeric,2),
       round((p.rate_base + (s.customer_id%10)*0.001)::numeric,4),
       s.start_date,
       s.start_date + (365*(1+s.seq%2))::int,
       CASE WHEN s.start_date + (365*(1+s.seq%2))::int < DATE '2026-12-28' THEN '到期'
            WHEN s.seq%37=5 THEN '冻结' ELSE '生效' END
FROM (
  SELECT ROW_NUMBER() OVER (ORDER BY c.customer_id, g) AS seq,
         c.customer_id,
         (CASE WHEN c.customer_scale='大型' THEN 600000000+(c.customer_id%7)*200000000
               WHEN c.customer_scale='中型' THEN 50000000+(c.customer_id%11)*40000000
               WHEN c.customer_scale='小型' THEN 5000000+(c.customer_id%13)*3500000
               ELSE 500000+(c.customer_id%17)*300000 END)
           * (0.5+(c.customer_id%5)*0.2) AS approved,
         DATE '2025-01-01' + ((ROW_NUMBER() OVER (ORDER BY c.customer_id, g))*7 % 500)::int AS start_date
  FROM corp.customers c
  CROSS JOIN LATERAL generate_series(1, CASE WHEN c.customer_id%2=1 THEN 2 ELSE 1 END) g
  WHERE c.customer_id<=340
) s
JOIN corp.products p ON p.product_id = 1+(s.seq%5);

-- 借据 1500 笔：k%29=0 逾期（51 笔钩子）
INSERT INTO corp.loan_drawdowns (drawdown_id, facility_id, drawdown_date, amount, term_months, status)
SELECT k,
       1+(k*7%510),
       LEAST(DATE '2025-06-01' + (k%540), DATE '2026-12-20'),
       round((1000000 + (k*37%50)*1000000)::numeric,2),
       (3+k%34)::smallint,
       CASE WHEN k%29=0 THEN '逾期' WHEN k%3=0 THEN '结清' ELSE '正常' END
FROM generate_series(1,1500) k;

-- 交易流水 12000 笔（2026-10-01..2026-12-27）
INSERT INTO corp.transactions (customer_id, txn_date, amount, direction, channel, counterparty_name)
SELECT 1+(k*13%400),
       DATE '2026-10-01' + (k*7%88),
       round((10000 + (k*911%990)*10000)::numeric,2),
       CASE WHEN k%2=0 THEN '收' ELSE '付' END,
       (ARRAY['柜面','网银','票据','聚合支付'])[1+(k%4)],
       (ARRAY['华东商贸','南方建材','中原物资','北方能源','江南纺织','西部矿业','滨海化工','珠江电子',
              '齐鲁钢铁','巴蜀食品','三秦煤业','荆楚汽配','吴越丝绸','岭南药业','燕赵装备','关中粮仓'])[1+(k%16)] || '有限公司'
FROM generate_series(1,12000) k;

INSERT INTO corp.campaigns (campaign_id, campaign_name, campaign_type, target_segment, start_date, end_date, budget, owner_branch_id) VALUES
 (1,'2026 春季对公拓客行动','获客','新注册企业','2026-02-15','2026-04-30',500000,1),
 (2,'代发工资联动营销','交叉销售','已开户企业员工代发','2026-03-01','2026-06-30',350000,2),
 (3,'结算户活客专项','活客','半年无交易睡眠户','2026-07-01','2026-09-30',200000,3),
 (4,'四季度供应链金融专项营销','交叉销售','供应链核心企业及上下游','2026-10-08','2026-12-20',800000,2),
 (5,'票据贴现利率优惠活动','交叉销售','有票据结算需求客户','2026-07-15','2026-09-30',300000,5),
 (6,'大客户留客走访计划','留客','存款前 100 大客户','2026-10-01','2026-11-30',250000,1),
 (7,'普惠金融入园惠企','获客','园区小微客户','2026-09-01','2026-11-30',400000,6),
 (8,'年末存款冲刺营销','留客','存量对公客户','2026-12-01','2026-12-31',600000,4);

-- 活动 4（四季度供应链金融）：客户 1..220，确定性响应率≈62%、转化率≈18%
INSERT INTO corp.campaign_responses (response_id, campaign_id, customer_id, contact_date, channel, responded, converted, converted_product_id)
SELECT j, 4, j,
       DATE '2026-10-08' + (j%70),
       (ARRAY['电话','拜访','短信','线上沙龙'])[1+(j%4)],
       (j*7%100)<62,
       (j*7%100)<62 AND (j*13%100)<29,
       CASE WHEN (j*7%100)<62 AND (j*13%100)<29 THEN 5 END
FROM generate_series(1,220) j;

-- 其余 7 个活动各 140 条触达（response_id 段互不重叠）
INSERT INTO corp.campaign_responses (response_id, campaign_id, customer_id, contact_date, channel, responded, converted, converted_product_id)
SELECT 220 + (c.cid-1)*140 + j - CASE WHEN c.cid>4 THEN 140 ELSE 0 END,
       c.cid,
       1+(j*37+c.cid*11)%400,
       cc.start_date + (j%30),
       (ARRAY['电话','拜访','短信','线上沙龙'])[1+((j+c.cid)%4)],
       (j*7+c.cid)%10<5,
       (j*7+c.cid)%10<5 AND (j+c.cid)%10<2,
       CASE WHEN (j*7+c.cid)%10<5 AND (j+c.cid)%10<2 THEN 1+(c.cid%5) END
FROM (VALUES (1),(2),(3),(5),(6),(7),(8)) AS c(cid)
JOIN corp.campaigns cc ON cc.campaign_id=c.cid
CROSS JOIN LATERAL generate_series(1,140) AS j;

-- ============ 钩子自检 ============
\echo '== row counts =='
SELECT 'customers' t, count(*) FROM corp.customers
UNION ALL SELECT 'deposits', count(*) FROM corp.deposits
UNION ALL SELECT 'facilities', count(*) FROM corp.credit_facilities
UNION ALL SELECT 'drawdowns', count(*) FROM corp.loan_drawdowns
UNION ALL SELECT 'transactions', count(*) FROM corp.transactions
UNION ALL SELECT 'responses', count(*) FROM corp.campaign_responses;

\echo '== hook1: 制造业 10→12 月降幅>20% 客户数（应为 15） =='
SELECT count(*) FROM corp.deposits a
JOIN corp.deposits b USING (customer_id)
JOIN corp.customers c ON c.customer_id=a.customer_id
WHERE a.snapshot_month='2026-10-01' AND b.snapshot_month='2026-12-01'
  AND c.industry_code=1 AND b.balance < a.balance*0.8;

\echo '== hook2: 逾期借据数（应为 51）与总额 =='
SELECT count(*), sum(amount) FROM corp.loan_drawdowns WHERE status='逾期';

\echo '== hook3: 活动4 触达/响应/转化 =='
SELECT count(*), sum(responded::int), sum(converted::int) FROM corp.campaign_responses WHERE campaign_id=4;

\echo '== hook4: 12 月存款>5亿且无生效授信的大型户（应≈6） =='
SELECT count(*) FROM corp.deposits d
JOIN corp.customers c USING (customer_id)
WHERE d.snapshot_month='2026-12-01' AND d.balance>500000000 AND c.customer_scale='大型'
  AND NOT EXISTS (SELECT 1 FROM corp.credit_facilities f WHERE f.customer_id=c.customer_id AND f.status='生效');

\echo '== hook5: 授信使用率 top3 =='
SELECT c.customer_name, round(sum(f.used_amount)/sum(f.approved_amount),4) u
FROM corp.credit_facilities f JOIN corp.customers c USING (customer_id)
WHERE f.status='生效' GROUP BY c.customer_id ORDER BY u DESC LIMIT 3;
\echo SEED_DONE
