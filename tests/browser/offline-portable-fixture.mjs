/* global document */
import { createHash } from 'node:crypto';

// Real local image files for the projector comparison. No requests to providers.
export async function portableArtwork(browser, sources) {
  const page = await browser.newPage();
  const images = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 960; canvas.height = 600;
    const c = canvas.getContext('2d');
    const rect = (x, y, w, h, r, color) => {
      c.fillStyle = color; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill();
    };
    const circle = (x, y, r, color) => {
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fillStyle = color; c.fill();
    };
    const bytes = async type => {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, type, 0.93));
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    };
    const tape = (paper, ink) => {
      rect(0, 0, 960, 600, 45, '#12191e');
      rect(15, 15, 930, 570, 34, '#212d35');
      rect(46, 48, 868, 390, 24, paper);
      for (const [i, color] of ['#e26953', '#ee983b', '#efc350'].entries()) rect(46, 245 + i * 44, 868, 44, 0, color);
      c.fillStyle = ink; c.font = 'bold 44px Arial'; c.fillText('A', 82, 118);
      c.fillText('90', 818, 118);
      for (const y of [106, 150]) rect(150, y, 640, 3, 0, ink);
      rect(151, 198, 658, 190, 92, '#1a222c');
      rect(383, 247, 194, 91, 12, '#617982');
      for (const x of [255, 705]) {
        circle(x, 293, 73, '#d4d7ca'); circle(x, 293, 54, '#0d1720');
        for (let i = 0; i < 6; i++) circle(x + Math.cos(i * Math.PI / 3) * 51, 293 + Math.sin(i * Math.PI / 3) * 51, 10, '#d4d7ca');
      }
      rect(160, 467, 640, 133, 30, '#374750');
      for (const x of [200, 290, 670, 760]) circle(x, 554, 16, '#0a141b');
      for (const x of [33, 927]) for (const y of [32, 567]) circle(x, y, 9, '#9aa7a2');
    };
    tape('#f6ebcf', '#263347');
    const png = await bytes('image/png');
    tape('#bbdfd6', '#233650');
    const jpeg = await bytes('image/jpeg');
    const gradient = c.createLinearGradient(0, 0, 960, 600);
    gradient.addColorStop(0, '#121c37'); gradient.addColorStop(1, '#154956');
    rect(0, 0, 960, 600, 0, gradient);
    for (let r = 20; r < 800; r += 18) {
      c.beginPath(); c.arc(860, 470, r, 0, Math.PI * 2); c.strokeStyle = '#ffffff0c'; c.stroke();
    }
    return [png, jpeg, await bytes('image/webp')];
  });
  await page.close();
  return sources.map((asset, i) => {
    if (!images[i]) return asset;
    const bytes = Buffer.from(images[i]);
    return { ...asset, width: 960, height: 600, bytes, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
}

export const tapeAnswer = 'Magnetofonová kazeta';
export const recapAnswer = 'Gramofon';

export async function portableCopy(slides, image, external) {
  for (const s of slides.docs) {
    const kind = s.get('kind'), first = s.get('position') < image.get('position');
    const copy = {
      intro: ['JustKvíz', 'Večer plný vzpomínek'],
      free: first ? ['Hudba doma', 'Na čem se přehrávají vinylové desky?', recapAnswer]
        : ['Zpátky v čase', 'Kolik let má jedno desetiletí?', 'Deset'],
      image: ['Poznáte ji?', 'Na co jsme si dříve nahrávali písničky z rádia?', tapeAnswer],
      video: ['Televizní zkouška', 'Jakou barvu má první pruh zleva?', 'Červenou'],
      audio: ['Zkouška sluchu', 'Je tón v ukázce stálý, nebo se mění?', 'Stálý'],
      end: ['Děkujeme za hru', 'Těšíme se na další společný večer.'],
    }[kind];
    if (copy) await s.ref.update({ title: copy[0], text: copy[1], ...(copy[2] ? { correctAnswer: copy[2] } : {}),
      ...(kind === 'image' ? { questionImage: external, design: { showLogo: false, accentColor: '#FFD165' },
        answerDesign: { backgroundColor: '#142C3E' }, moderatorNote: 'Nechte týmům chvíli na rozmyšlenou.' } : {}),
      ...(kind === 'intro' ? { moderatorNote: '</script><script>window.injected=true</script>' } : {}) });
  }
}
