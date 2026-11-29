---
title: 参考清单：原型机部件清单
published: 2026-02-15
updated: 2026-02-15
description: 对PlanktoScope的BOM表做了一个整理，供后续检查使用
author: huazai666
image: /media/previous-blog/content/_resources/de559b88a0cb61d709b28b72129c5e0b.png
category: BOM
tags:
- 原型机
- BOM
draft: false
---
这是一份 **2026 年 2 月 14 日**整理的 PlanktoScope 原型机参考清单，方便按模块核对。

> [!NOTE]
> 这是原型机参考，不代表当前实物的装机配置。采购前请按手头版本复核型号和数量。

## 按模块查部件

<div class="bom-tools" data-bom-tools hidden>
  <label>筛选模块或部件 <input type="search" placeholder="例如：镜头、HAT 1.3"></label>
  <button type="button" data-bom-export>下载当前结果 CSV</button>
  <span role="status" aria-live="polite"></span>
</div>

| 模块 | 主要部件 | 下方详图编号 |
| --- | --- | --- |
| 计算与存储 | Raspberry Pi 4 Model B（4 GB）、散热片、128 GB microSD | 1、2、6 |
| 驱动与供电 | HAT 1.3、TMC5160、风扇、电源插座和开关、12 V / 4 A 适配器 | 5、11、12、32、33 |
| 光学与照明 | Raspberry Pi HQ Camera、25 mm 和 12 mm M12 镜头、转接座、白光 LED | 7、8 |
| 流路与采样 | 蠕动泵、软管组件、废液管组件、20 mL 注射器、气泡组件、Flowcell 300 V2.6 | 4、26–29、31 |
| 结构与紧固 | 80 mm 线性步进电机、竹板、密封圈、螺钉、螺母、铜柱、脚垫、防水箱 | 3、10、13–25、34 |
| 连接线 | 30 cm 双头 2 针排线 | 9 |

## 原清单与详图

以下保留原清单的编号和图片，便于对照旧记录；编号 30 在原文中未列出。

1. [Raspberry Pi 4 Model B 4 Go（树莓派4）](https://www.kubii.com/en/nano-computers/2772-raspberry-pi-4-model-b-4gb-5056561800349.html)
* * *
![9749ce7799e4b7854407af58830d5edd.png](/media/previous-blog/content/_resources/9749ce7799e4b7854407af58830d5edd.png)
* * *
2. [Heat Sink（散热片）](https://fr.rs-online.com/web/p/hat-et-complements-raspberry-pi/2011444?cm_mmc=FR-PLA-DS3A-_-google-_-CSS_FR_FR_PMAX_Catch+All-_--_-2011444&matchtype=&&gad_source=1&gclid=CjwKCAiAxKy5BhBbEiwAYiW--yJ9N5TuFlIGC_fsV4eFAB4B-9SbGdsuW7X-uFA1kJkDm56km2q_dxoCjmkQAvD_BwE&gclsrc=aw.ds)	
* * *
![f327b60eacded0787c5af0d9939b9645.png](/media/previous-blog/content/_resources/f327b60eacded0787c5af0d9939b9645.png)
* * *
3. [Linear Stepper Motor C - 80mm（线性步进电机）](https://www.aliexpress.com/item/4000834477859.html?spm=a2g0o.productlist.main.25.675fhWPZhWPZE4&algo_pvid=135f760f-8122-447e-a645-5fe6dea04c5b&algo_exp_id=135f760f-8122-447e-a645-5fe6dea04c5b-12&pdp_npi=4%40dis%21EUR%2124.04%2121.39%21%21%2125.16%2122.39%21%40211b664d17309929361687618e2787%2112000035336108993%21sea%21FR%216130475287%21X&curPageLogUid=OTlX4BL6IjuI&utparam-url=scene%3Asearch%7Cquery_from%3A&gatewayAdapt=fra2glo)
* * *
   ![0a266b288f96e86ebe27b88c147125f0.png](/media/previous-blog/content/_resources/0a266b288f96e86ebe27b88c147125f0.png)
* * *
4. [Peristaltic pump - KAS B12 SF（蠕动泵）	](https://www.aliexpress.com/item/32823465562.html?spm=a2g0o.order_detail.order_detail_item.3.37897d5650fyEh&gatewayAdapt=fra2glo)	
* * *
![ee77ecb5b870a376af8cc3675e2cec42.png](/media/previous-blog/content/_resources/ee77ecb5b870a376af8cc3675e2cec42.png)
* * *
5. HAT 1.3 Assy（控制驱动板）
* * *
![de559b88a0cb61d709b28b72129c5e0b.png](/media/previous-blog/content/_resources/de559b88a0cb61d709b28b72129c5e0b.png)
* * *
> PlanktoScope HAT 1.3 PCB（PCB板）
![3D_PCB_2026-01-18.png](/media/previous-blog/content/_resources/3D_PCB_2026-01-18.png)
* * *
> Axial Fan RS PRO 5 V - 40 x 40 x 10mm（散热风扇）
![fcc4d87f1a714ae0727271da15821b0d.png](/media/previous-blog/content/_resources/fcc4d87f1a714ae0727271da15821b0d.png)
* * *
> Screw TBHC EMBASE M3X14 INOX A2	(M3*14螺丝)
![7915348ba1cf1d249f749f736bdff320.png](/media/previous-blog/content/_resources/7915348ba1cf1d249f749f736bdff320.png)
* * *
>  Square nuts M3x5.5x1.8 (M3*5.5*1.8方形螺母)
![4eefcafbcbb33a6f258cd0bc98b47c7f.png](/media/previous-blog/content/_resources/4eefcafbcbb33a6f258cd0bc98b47c7f.png)
* * *
> Driver TMC 5160 Assy	(步进电机驱动模块)
![2fe7de9960f80d865e31fcc80d12d3fd.png](/media/previous-blog/content/_resources/2fe7de9960f80d865e31fcc80d12d3fd.png)
* * *
6. Micro SD Card 128Go and Sd Card Adapter（128G SD卡及转换器）
* * *
![05197fde278a0b482e1aa23bad1783a7.png](/media/previous-blog/content/_resources/05197fde278a0b482e1aa23bad1783a7.png)
* * *
7. Optic 20-200 Assy	(镜头组装模块)
* * *
> HQ Camera Pi Official - C to CS	(可高质量摄像头)(可更换镜头)
![6d2dfc31e87298de47e331852210b904.png](/media/previous-blog/content/_resources/6d2dfc31e87298de47e331852210b904.png)
* * *
> CM1L10 （镜头扩展管）	
![44057ec85efda68caf0becece42b9c7d.png](/media/previous-blog/content/_resources/44057ec85efda68caf0becece42b9c7d.png)
* * *
> M12 Lens 25MM 5MP 1/2"（M12接口500万像素分辨率25mm定焦镜头）
![d92d7421d5e39c6ffc010a93a874b14e.png](/media/previous-blog/content/_resources/d92d7421d5e39c6ffc010a93a874b14e.png)
* * *
> M12 Lens 12MM 5MP 1/2.5"（M12接口500万像素分辨率12mm定焦镜头）
![82c7e9fd21b7a1bf13ed570eaeddcadf.png](/media/previous-blog/content/_resources/82c7e9fd21b7a1bf13ed570eaeddcadf.png)
* * *
> S1TM12 - SM1 to M12 x 0.5 Lens Cell Adapter(相机转换接头和安装底座)
![8f86dd3a0139619834435d3c68fec822.png](/media/previous-blog/content/_resources/8f86dd3a0139619834435d3c68fec822.png)
* * *
8. LED Assy（LED模块）
* * *
> JST 1.25mm Male Connectors 200 mm（1.25mm LED连接线）
![441e2b509d1731f45544cd89cd38645a.png](/media/previous-blog/content/_resources/441e2b509d1731f45544cd89cd38645a.png)
* * *
> Super Bright White 5mm LED	(5mm 白光LED灯)
![6448232959831201d99c20d27f0e35b5.png](/media/previous-blog/content/_resources/6448232959831201d99c20d27f0e35b5.png)
* * *
> 连接示意图
![450d11fbfb504d07321798d13957af1a.png](/media/previous-blog/content/_resources/450d11fbfb504d07321798d13957af1a.png)
* * *
9. Connecting ribbon cable 30cm_2P_DoubleHead（2pin 排线）
* * *
![5af191685f89fa4b080d5bd2b28adabf.png](/media/previous-blog/content/_resources/5af191685f89fa4b080d5bd2b28adabf.png)
* * *
10. Nylon Flat Insulating Washers M3 x 8mm x 1mm	（尼龙绝缘平垫圈）
* * *
![9ad493829b1ac1f9160ce27d0f9f5891.png](/media/previous-blog/content/_resources/9ad493829b1ac1f9160ce27d0f9f5891.png)
* * *
11. Alim Jack Assy（电源插座组件）
* * *
![5f7f16c77b9434146412fae6e440b5e3.png](/media/previous-blog/content/_resources/5f7f16c77b9434146412fae6e440b5e3.png)
* * *
> DC Power Jack Shield - 5,5mm 2,1mm（直流电源插座）（带屏蔽罩）
* * *
>Bullet Connector 3.5mm Male + Female（3.5毫米公母对插子弹头连接器）
![1ba77959ebd2a711baa0607f64ee265f.png](/media/previous-blog/content/_resources/1ba77959ebd2a711baa0607f64ee265f.png)
* * *
12. OnOff Button Assy（开关按键组件）
* * *
> Electrically locked push buttons Gebildet 16mm 	
![a30eeb6489852258838bcf7dc1461ae4.png](/media/previous-blog/content/_resources/a30eeb6489852258838bcf7dc1461ae4.png)
* * *
> Bullet Connector 3.5mm Male + Female（3.5毫米公母对插子弹头连接器）
![1ba77959ebd2a711baa0607f64ee265f.png](/media/previous-blog/content/_resources/1ba77959ebd2a711baa0607f64ee265f.png)	
* * *
13. Structure Bamboo Plate Equipped	
* * *
> Structure Bamboo Plate V2.6
* * *
> Insert M2.5 3mm x 3.5mm Laiton （M2.5 黄铜螺纹嵌件）
![45243e0c84e155f492a35ccf1d577aad.png](/media/previous-blog/content/_resources/45243e0c84e155f492a35ccf1d577aad.png)
* * *
> Insert M2 de 3 mm x 3,5 mm（M2 螺纹嵌件）
![c225c9b18ffde91409fb0e1679c2be22.png](/media/previous-blog/content/_resources/c225c9b18ffde91409fb0e1679c2be22.png)
* * *
> Black Neodyme Magnet - Diam. 5mm - Thickness 3mm	（钕磁铁）
![a0c1f6c1dec75e91c3da5786eb31da32.png](/media/previous-blog/content/_resources/a0c1f6c1dec75e91c3da5786eb31da32.png)
* * *
14. 304 stainless steel screw, knurled head M2,5 x 12 mm（M2.5*12滚花头螺丝）
* * *
![cde146b9d0eebf09b8f58a0cc1da9719.png](/media/previous-blog/content/_resources/cde146b9d0eebf09b8f58a0cc1da9719.png)
* * *
15. O-ring RS PRO, int. Ø 18mm, ext. Ø 23mm, thickness 2.5mm(O型圈)
* * *
![933acc2d8fffedfaebbf28783b123eac.png](/media/previous-blog/content/_resources/933acc2d8fffedfaebbf28783b123eac.png)
* * *
16. NUT HU M2.5 INOX A2 DIN 934（M2.5螺母）
* * *
![450106bfe892c553de7c954c7ea08ecb.png](/media/previous-blog/content/_resources/450106bfe892c553de7c954c7ea08ecb.png)
* * *
17. Square nuts M3x5.5x1.8 （M3*5.5方形螺母）
* * *
![3a3fa5935aafc2d38004839f27c9e765.png](/media/previous-blog/content/_resources/3a3fa5935aafc2d38004839f27c9e765.png)
* * *
18. Screw TBHC EMBASE M3X16 INOX A2	（M3*16螺丝）
* * *
![eb46ea13169331cd1a34b1cfcb24fe62.png](/media/previous-blog/content/_resources/eb46ea13169331cd1a34b1cfcb24fe62.png)
* * *
19. Screw TCHC M2.5X5 INOX A2 EF DIN 912	（M2.5*5螺丝）
* * *
![8fc7a5f825e1f48886942b6224ae2773.png](/media/previous-blog/content/_resources/8fc7a5f825e1f48886942b6224ae2773.png)
* * *
20. HEXAGONAL SPACER M2X5 X=4 MALE/FEMALE NICKEL-PLATED BRASS	（M2*5铜柱）
* * *
![b5a1da3fd96753943dffd06a3e3e348f.png](/media/previous-blog/content/_resources/b5a1da3fd96753943dffd06a3e3e348f.png)
* * *
21. HEXAGONAL SPACER M2X12 MALE/FEMALE NICKEL-PLATED BRASS	（M2*12铜柱）
* * *
![8c68d5c8a2796c20769edcbbe6d775ee.png](/media/previous-blog/content/_resources/8c68d5c8a2796c20769edcbbe6d775ee.png)
* * *
22. Screw TCHC M2X4 INOX A2 EF DIN 912（M2*4内六角圆柱头螺丝）
* * *
![0964d7893612da94629e59572154cb80.png](/media/previous-blog/content/_resources/0964d7893612da94629e59572154cb80.png)
* * *
23. Screw TCHC M2.5X10 INOX A2 EF DIN 912（M2.5*10内六角圆柱头螺丝）	
* * *
![c74e0cdaf6a913205a1a6003ee8cd2df.png](/media/previous-blog/content/_resources/c74e0cdaf6a913205a1a6003ee8cd2df.png)
* * *
24. Screw TCHC M2.5X16 INOX A2 EF DIN 912（M2.5*16内六角圆柱头螺丝）	
* * *
![c048246c60cce0c4715695bbb5ae515e.png](/media/previous-blog/content/_resources/c048246c60cce0c4715695bbb5ae515e.png)
* * *
25. Rubber feet with holes Diam. 15mm - Thick. 7mm（带中心安装孔的圆形橡胶脚垫）	
* * *
![675a953af8d2d2667988cd5e42099f4e.png](/media/previous-blog/content/_resources/675a953af8d2d2667988cd5e42099f4e.png)
* * *
26. Kit Hose Bag	（液路工具包）
* * *
> Barbed to Female Luer Adapter for 1/16" ID Soft-Walled Tubing（母Luer接口倒刺式转接头）
![b4da98553a15c1f79ec88ce5f52b1e27.png](/media/previous-blog/content/_resources/b4da98553a15c1f79ec88ce5f52b1e27.png)
* * *
> Barbed to Male Luer Adapter for 1/16" ID Soft-Walled Tubing	（公Luer接口倒刺式转接头）
![0a35d81fb3cbb651016e454d9ebf4b16.png](/media/previous-blog/content/_resources/0a35d81fb3cbb651016e454d9ebf4b16.png)
* * *
> Robert clip for soft tubing 3 to 6 mm（3-6mm罗伯特软管夹）
![1e6fe6f943d297f25126911a4d2dbfe2.png](/media/previous-blog/content/_resources/1e6fe6f943d297f25126911a4d2dbfe2.png)
* * *
27. Trash Falcon Tube Assy		
* * *
> Falcon tube conic 50ml（50ml 锥形离心管）
![3d4a6627e546a1456f3bc76c80557531.png](/media/previous-blog/content/_resources/3d4a6627e546a1456f3bc76c80557531.png)
* * *
> Barbed to Female Luer Adapter for 1/16" ID Soft-Walled Tubing（母Luer接口倒刺式转接头）
![b4da98553a15c1f79ec88ce5f52b1e27.png](/media/previous-blog/content/_resources/b4da98553a15c1f79ec88ce5f52b1e27.png)
* * *
> 2.4mm elbow connector（2.4mm弯管接头）
![ee77e6de7a03d2bee87a3432c287ea8c.png](/media/previous-blog/content/_resources/ee77e6de7a03d2bee87a3432c287ea8c.png)
 * * *
28. Plastipak Luer Syringes, 20ml（20ml注射器）
* * *
![ef80e2585ad21bc3af69a9324231fe2b.png](/media/previous-blog/content/_resources/ef80e2585ad21bc3af69a9324231fe2b.png)
* * *
29. Kit Bubbler
* * *
> 	Bubbler mini pump oxygene USB + regulation valve（USB 供氧气泵+调节阀）
![0ffd9223d686bc71b4e2d02f47b1e670.png](/media/previous-blog/content/_resources/0ffd9223d686bc71b4e2d02f47b1e670.png)	
* * *
> Barbed to Female Luer Adapter for 1/16" ID Soft-Walled Tubing	
（母Luer接口倒刺式转接头）
![b4da98553a15c1f79ec88ce5f52b1e27.png](/media/previous-blog/content/_resources/b4da98553a15c1f79ec88ce5f52b1e27.png)
* * *
> Bubbler Needle Assy	
> 1 Round capillary in 304 stainless steel 1.5x1.1x500mm（不锈钢毛细管针）
![9c0333122557eb5a0f8194452eef37a9.png](/media/previous-blog/content/_resources/9c0333122557eb5a0f8194452eef37a9.png)
* * *
> 2 Barbed to Male Luer Adapter for 1/16" ID Soft-Walled Tubing（公Luer接口倒刺式转接头）
![0a35d81fb3cbb651016e454d9ebf4b16.png](/media/previous-blog/content/_resources/0a35d81fb3cbb651016e454d9ebf4b16.png)
* * *
31. Flowcell 300 V2.6 Pack of 6（流通池）
* * *
![99efd7fca653784b5a072459fb4bd437.png](/media/previous-blog/content/_resources/99efd7fca653784b5a072459fb4bd437.png)
* * *
32. AC Adaptor 12V 4A 2.1MM（12V电源适配器）		
* * *
![056e06f0232b07ceb6bb24291f25d619.png](/media/previous-blog/content/_resources/056e06f0232b07ceb6bb24291f25d619.png)
* * *
33. AC Power cord AC-C7 - EU		
* * *
![110a000aaca575d5296425099044f479.png](/media/previous-blog/content/_resources/110a000aaca575d5296425099044f479.png)
* * *
34. Waterproof Protective Suitcase Black（防水箱）
* * *
![0dc8b6afc7becc13edf9d059bfe2efa9.png](/media/previous-blog/content/_resources/0dc8b6afc7becc13edf9d059bfe2efa9.png)
* * *


