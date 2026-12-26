// 相册元信息（用户在配置文件中填写）
export type GalleryAlbum = {
	id: string; // URL slug + 目录名，如 "japan-2025"
	name: string; // 相册名称
	description?: string; // 相册描述
	date?: string; // 日期
	/** 文件名或图片路径对应的日期（YYYY-MM-DD）或 ISO 时间，省略时区按站点时区处理。 */
	photoDates?: Record<string, string>;
	location?: string; // 拍摄地点
	tags?: string[]; // 标签（用于首页筛选）
	cover?: string; // 手动指定封面（可选，省略则自动取 cover.* 或第一张）
	password?: string; // 加密密码（非空时启用加密）
	passwordHint?: string; // 密码提示
};

// 相册配置
export type GalleryConfig = {
	/** 仅填写访客可读的图床目录，用于相册总览和首页轮播。 */
	host?: {
		origin: string;
		directory: string;
		limit: number;
		exclude?: string[];
	};
	albums: GalleryAlbum[];
	columnWidth?: number; // 瀑布流最小列宽(px)，默认 240，浏览器根据容器宽度自动计算列数
};
