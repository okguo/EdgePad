-- 分享链接权限可切换：权限不再由"匹配哪列 token"隐含，
-- 而是所匹配 token 的 can_edit 标志；管理员可切换已发出链接的只读/读写（URL 不变）

ALTER TABLE shares ADD COLUMN read_can_edit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shares ADD COLUMN edit_can_edit INTEGER NOT NULL DEFAULT 1;
