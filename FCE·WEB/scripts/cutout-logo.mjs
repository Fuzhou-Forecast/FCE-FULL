// 将 logo.png 的纯色深蓝背景抠掉，输出透明背景 logo-cut.png
// 原理：取四角背景色，按像素与背景色的距离计算 alpha（距离远超阈值的保留，中间为羽化区）
import Jimp from 'jimp';

const SRC = 'src/assets/img/logo.png';
const DST = 'src/assets/img/logo-cut.png';

const image = await Jimp.read(SRC);
const { width: w, height: h } = image.bitmap;

// 采样四角背景色取平均
const corners = [
  [3, 3], [w - 4, 3], [3, h - 4], [w - 4, h - 4],
].map(([x, y]) => Jimp.intToRGBA(image.getPixelColor(x, y)));
const bg = corners.reduce(
  (a, c) => ({ r: a.r + c.r / 4, g: a.g + c.g / 4, b: a.b + c.b / 4 }),
  { r: 0, g: 0, b: 0 },
);
console.log('background color ~', bg);

const FULL_KEEP = 70;   // 距离 >= 此值：完全不透明
const FULL_CLEAR = 22;  // 距离 <= 此值：完全透明

image.scan(0, 0, w, h, function (x, y, idx) {
  const r = this.bitmap.data[idx], g = this.bitmap.data[idx + 1], b = this.bitmap.data[idx + 2];
  const d = Math.sqrt((r - bg.r) ** 2 + (g - bg.g) ** 2 + (b - bg.b) ** 2);
  let a;
  if (d <= FULL_CLEAR) a = 0;
  else if (d >= FULL_KEEP) a = 255;
  else a = Math.round(((d - FULL_CLEAR) / (FULL_KEEP - FULL_CLEAR)) * 255);
  this.bitmap.data[idx + 3] = a;
});

// 裁掉四周已透明的边缘，让 logo 紧凑
image.autocrop({ tolerance: 0.002 });
await image.writeAsync(DST);
const out = await Jimp.read(DST);
console.log('output size:', out.bitmap.width, 'x', out.bitmap.height);
