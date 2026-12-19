// 用抠好的 logo 生成正方形 favicon（透明底、居中留白）
import Jimp from 'jimp';

const logo = await Jimp.read('src/assets/img/logo-cut.png');
const size = 256;
const canvas = new Jimp(size, size, 0x00000000);

const targetW = Math.round(size * 0.84);
const targetH = Math.round((logo.bitmap.height / logo.bitmap.width) * targetW);
const scaled = logo.clone().resize(targetW, targetH);

canvas.composite(scaled, Math.round((size - targetW) / 2), Math.round((size - targetH) / 2));
await canvas.writeAsync('public/favicon.png');
console.log('favicon written:', targetW, 'x', targetH, 'in', size, 'x', size);
