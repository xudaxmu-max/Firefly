---
title: "墨迹 InkDro开源！"
published: 2026-12-26T21:38:00+08:00
description: "写了个 Windows 屏幕标注小工具。按住 F9 圈出重点，松开就能继续操作，笔迹过几秒自己淡去。"
author: XUDA
image: /media/inkdrop/cover.webp
category: 工程笔记
tags:
  - 开源工具
  - Windows
  - InkDrop
draft: false
---

组会上讲电路图，有时一句「看左边那个电阻」说完，大家还在找。再补一句「往上一点」，好像也没清楚多少。其实拿笔圈一下就够了。

所以我写了个 Windows 屏幕标注小工具，叫 **墨迹（InkDrop）**。今天把它开源了，先看一段 21 秒的演示。

<video controls playsinline preload="none" width="1920" height="1080" poster="/media/inkdrop/cover.webp" src="/media/inkdrop/demo.mp4" aria-label="墨迹演示，展示五种画笔、激光笔、聚光灯和放大镜" style="display:block;width:100%;height:auto;aspect-ratio:16/9;border-radius:1rem;background:#101014"><a href="/media/inkdrop/demo.mp4">下载演示视频</a></video>

## 按住 F9，画一笔

按住 **F9**，用鼠标左键在屏幕上圈出重点。松开 F9 就能接着翻 PPT、拖动模型。每一笔从松开鼠标那一刻开始计时，默认 4 秒后淡去，省得讲到一半还要找橡皮。

有个小细节我很喜欢。画完圈先别松开鼠标，停半秒，手画的歪圈就会自动修成椭圆。

要顺着一条线路慢慢讲，就按 **F8** 连续标注，讲完点一下右键退出。画笔有墨迹、电弧、荧光笔、毛笔和星尘五种。遇到图纸上特别小的标号，可以直接打开放大镜。想把这张带标注的图发给别人，点工具栏上的取景框，粘贴到聊天框就行。

> 线上演示记得共享整个屏幕。只共享一个应用窗口时，对方可能看不到你画的那一层。

## 下载与源码

支持 Windows 10 / 11 x64，下载后双击 `InkDrop.exe` 就能用，免安装，也可以离线使用。源码按 MIT 协议开放，欢迎来 GitHub 提建议。

**[下载 Windows 最新版](https://github.com/xudaxmu-max/InkDrop-Overlay/releases/latest/download/InkDrop.exe)**　·　[GitHub 源码](https://github.com/xudaxmu-max/InkDrop-Overlay)　·　[实验室](/projects/)
