# 加密文章的维护

公开仓库只保留文章的公开信息、封面和密文。两篇文章在 `src/content/posts/` 中的 Markdown 文件仅含 frontmatter，使用 `password: "sealed:v1"` 标记。正文和配图的密文在 `src/data/sealed-posts/<文章 ID>/`。正常构建和部署无需文章密码。

## 本地更新

1. 在 `private/posts/` 编辑原稿，文件名须与公开的 Markdown 文件一致，保留原稿的 `password: "env:FUSHI_TIAOJI_PASSWORD"`。配图放在 `private/<文章 ID>/`，正文里用 `/protected/<文章 ID>/<图片文件名>.bin` 引用。公开标题、封面等信息需要更新时，单独编辑公开文件的 frontmatter。
2. 在本机的 `.env` 或进程环境提供 `FUSHI_TIAOJI_PASSWORD`，执行 `node scripts/seal-posts.mjs`。脚本在私有目录临时构建，更新两篇文章的密文。换密码会同时更新两篇。移除配图时也要删除不再使用的对应密文。
3. 执行 `pnpm build` 和 `pnpm preview`，检查两篇文章能否解锁、显示图片。提交前用 `git diff --cached --stat` 确认没有原稿、原图、密码或备份。

`private/` 和 `.env` 已加入 Git 忽略规则。请单独备份这些本地文件。旧克隆可能仍含明文历史，重新克隆后再继续协作，避免把旧历史合并回公开分支。
