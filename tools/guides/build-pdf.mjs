/* global document */
import { chromium } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { chapters, model, states, startHere, quickGuide, videos, videoFor } from '../../apps/web/src/routes/admin/guides/guideContent.ts';

import { join } from 'node:path';
import { withNarration } from './audio.mjs';

const folder = process.argv[2] ?? 'output/guides';
const digest = createHash('sha256').update(JSON.stringify({ chapters, model, states, startHere, quickGuide, videos: videos.map(v => withNarration(folder, v)) })).digest('hex');
const logo = readFileSync('apps/web/public/brand/justkviz-white.svg', 'base64');
const esc = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const link = id => `<a href="https://justkviz.cz/admin/navody#${id}">VIDEO ${id.slice(0, 2)}</a>`;
const style = `
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;color:#142942;font:10.7pt/1.29 "Segoe UI",sans-serif;print-color-adjust:exact;-webkit-print-color-adjust:exact}
article{width:210mm;height:296.8mm;padding:0 13mm;position:relative;break-after:page}
article:last-child{break-after:auto}
header,footer,.index{display:flex;justify-content:space-between;align-items:center}
header{height:17mm;background:#102036;color:white;margin:0 -13mm 7mm;padding:0 13mm;letter-spacing:1.5px;font-weight:bold;font-size:9pt}
header img{width:37mm}header a{color:inherit;text-underline-offset:3px}header b{color:#ffcb46}
footer{position:absolute;bottom:6mm;left:13mm;right:13mm;border-top:1px solid #bbcbd6;color:#415870;font-size:9pt;padding-top:2mm}
main{height:254mm}
h1,h2,p{margin:0}h1{font-size:23pt;line-height:1.13;letter-spacing:-.7px}h1 i{font-style:normal;color:#007364;margin-right:3mm}
h2{font-size:14pt;margin:5mm 0 2mm}h3{margin:0 0 1mm;color:#006e63}
.lead{margin:3mm 0 4mm;padding:3mm 4mm;background:#e6f5f2;border-left:1mm solid #007264;font-size:1.06em}
.alert{background:#fff3d4;border-color:#d98903}
.row{display:grid;grid-template-columns:6% 23% 29% 42%;border-bottom:1px solid #d6e0e6;align-items:start;padding:var(--pad,2mm) 0}
.row>*{padding-right:2mm;overflow-wrap:anywhere}
.row span{color:#405872}.row strong{color:#006e62}
.labels{font-weight:bold;letter-spacing:1px;background:#172e47;color:white;padding:2mm 0;font-size:9pt}
.fixes{padding:1mm 0 0}.fixes p{margin-bottom:1.8mm}.fixes b{color:#804407}
.model{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm;margin-top:5mm}
.model div{border-top:1mm solid #078575;background:#edf5fa;padding:4mm}
.state{display:grid;grid-template-columns:32% auto;border-bottom:1px solid #cedce6;padding:2.5mm 0}
.index{border-bottom:1px solid #cedce6;padding:1.9mm 0}.index b{width:54%}.index span{color:#415870;width:35%}
.quick{display:grid;grid-template-columns:1fr 1fr;gap:6mm}.quick h2{color:#007165;border-bottom:2px solid #007165;padding-bottom:1.5mm}
.quick p{margin:0 0 2.2mm}.quick strong{display:block}.quick .warning{background:#fff2cf;padding:3mm}
`;
const sheet = (label, num, body) => `<article><header><img src="data:image/svg+xml;base64,${logo}" alt="JustKvíz"><b>${label}</b></header>
<main>${body}</main><footer><span>JustKvíz   ·   Návody pro obsluhu</span><span>${num}</span></footer></article>`;
const front = sheet(`PŘÍRUČKA PRO OBSLUHU    /    ${link(videos[0].id)}`, 1, `
<h1>Od první otázky po vyhlášení</h1>
<div class="model">${model.map(([name, text]) => `<div><h3>${name}</h3>${text}</div>`).join('')}</div>
<p class="lead alert">${startHere}</p>
<h2>Stavy akce</h2>${states.map(([name, text]) => `<div class="state"><b>${name}</b><span>${text}</span></div>`).join('')}
<h2>Postup večerem</h2>${chapters.map((c,i) => `<div class="index"><b>${c.letter}&emsp;${c.title}</b><span>Video ${videoFor(c.id).id.slice(0, 2)}</span>str. ${i+2}</div>`).join('')}
<div class="index"><b>Večer na místě</b><span>Tahák na jednu A4</span>str. 10</div>`);
function chapter(c, i) {
  return sheet(esc(c.when.toUpperCase()) + '     /     ' + link(videoFor(c.id).id), i+2, `
    <h1><i>${c.letter}</i> ${esc(c.title)}</h1>
    <p class="lead ${c.id === 'offline' ? 'alert' : ''}">${esc(c.intro)}</p>
    <div class="row labels"><div></div><div>KDE</div><div>CO UDĚLAT</div><div>VÝSLEDEK</div></div>
    ${c.steps.map((s,n) => `<div class="row"><strong>${n+1}.</strong><span>${esc(s.kde)}</span><b>${esc(s.tlačítko)}</b><div>${esc(s.výsledek)}</div></div>`).join('')}
    <h2>Když to nejde</h2>
    <div class="fixes">${c.problems.map(p => `<p><b>„${esc(p.hláška)}“</b> ${esc(p.řešení)}</p>`).join('')}</div>`);
}
function block([id, indices], heading, from = 0, to = indices.length) {
  const ch = chapters.find(c => c.id === id);
  return `<h2>${ch.letter} · ${heading ?? ch.title}</h2>` + indices.slice(from, to).map(n => {
    const s = ch.steps[n];
    return `<p><strong>${esc(s.tlačítko)}</strong>${esc(s.výsledek)}</p>`;
  }).join('');
}
const quick = sheet(`TAHÁK   /   ${link(videoFor('moderovani').id)}   +   ${link(videoFor('body').id)}`, 10, `<h1>Večer na místě</h1>
<p class="lead alert">${startHere}</p>
<div class="quick"><div>${block(quickGuide[0])}${block(quickGuide[1], undefined, 0, 3)}</div>
<div>${block(quickGuide[1], 'Po zápisu bodů', 3)}${block(quickGuide[2])}<p class="warning">${chapters[6].intro}</p></div></div>`);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const pages = [front, ...chapters.map(chapter), quick];
  await page.setContent('<!doctype html><html lang="cs"><meta charset="utf-8"><style>'+style+'</style><body>'+pages.join('')+'</body></html>');
  const sizes = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.querySelectorAll('main')].map(main => {
      for (let n=0; n<=30; n++) {
        main.style.setProperty('--pad', Math.max(.8,2.4-n*.12)+'mm');
        main.style.fontSize = (11.4-n*.1)+'pt';
        if (main.scrollHeight <= main.clientHeight && main.scrollWidth <= main.clientWidth) return main.style.fontSize;
      }
      throw Error('Přetečení stránky ' + main.querySelector('h1').textContent);
    });
  });
  const pdf = await PDFDocument.load(await page.pdf({ printBackground: true, preferCSSPageSize: true }));
  if (pdf.getPageCount() !== pages.length) throw Error('Nesouhlasí počet stran');
  pdf.setTitle('JustKvíz – Příručka pro obsluhu');
  pdf.setSubject('guideContent ' + digest);
  writeFileSync(join(folder, 'justkviz-prirucka.pdf'), await pdf.save());
  console.log(sizes);
} finally {
  await browser.close();
}
