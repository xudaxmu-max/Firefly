import { h } from "hastscript";
import { visit } from "unist-util-visit";
import { shouldAddNoReferrer } from "../utils/image-utils.ts";

/**
 * 将带有 alt 文本的图片转换为包含 figcaption 的 figure 元素的 rehype 插件
 *
 * @returns {Function} A transformer function for the rehype plugin
 */
export default function rehypeFigure() {
	return (tree) => {
		visit(tree, "element", (node, index, parent) => {
			// 只处理 img 元素
			if (
				node.tagName !== "img" ||
				parent?.properties?.className?.includes("signed-figure")
			) {
				return;
			}

			// 跳过已由其它插件接管渲染的图片（例如 plantuml）
			const classRaw = node.properties?.className;
			const classNames = Array.isArray(classRaw)
				? classRaw
				: typeof classRaw === "string"
					? classRaw.split(/\s+/)
					: [];
			if (classNames.includes("plantuml-image")) {
				return;
			}

			const imgProps = { ...node.properties };

			// 添加 referrerpolicy（如果需要）解决 403 问题
			// 无论是否有 alt，都要检查并添加 referrerpolicy
			if (imgProps.src && shouldAddNoReferrer(imgProps.src)) {
				imgProps.referrerpolicy = "no-referrer";
			}

			// 获取 alt 属性
			const alt = imgProps.alt;
			const src = String(imgProps.src || "");
			const diagram = /\.svg(?:[?#]|$)/i.test(src);
			const frame =
				src.startsWith("https://tu.87651818.xyz/file/pic/blog/") ||
				/^(?:\.{1,2}\/|\/_astro\/)/.test(src) ||
				(src.startsWith("/media/") &&
					!src.startsWith("/media/previous-blog/") &&
					(diagram || /\.gif(?:[?#]|$)/i.test(src)));
			const image = frame
				? h(diagram ? "span.signed-figure.diagram" : "span.signed-figure", [
						h("img", imgProps),
					])
				: h("img", imgProps);

			// 如果没有 alt 属性或 alt 为空字符串，则只更新属性并保持原样
			if (!alt || alt.trim() === "") {
				if (frame && parent && typeof index === "number")
					parent.children[index] = image;
				else node.properties = imgProps;
				return;
			}

			// 创建 figure 元素，包含处理后的 img 和居中的 figcaption
			const figure = h("figure", [image, h("figcaption", alt)]);

			// 居中显示
			const centerFigure = h("center", figure);

			// 替换当前的 img 节点为 figure 节点
			if (parent && typeof index === "number") {
				parent.children[index] = centerFigure;
			}
		});
	};
}
