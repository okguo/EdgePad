-- 分享访问密码：shares.password_hash 为 NULL 表示完全开放；
-- 有值（SHA-256 hex）表示访问该文档的任一种分享链接均需提供 2-4 位数字密码

ALTER TABLE shares ADD COLUMN password_hash TEXT;
