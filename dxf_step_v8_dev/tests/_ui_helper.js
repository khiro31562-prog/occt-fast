// 画面テスト共通の補助。
//   installUi(page, sink): 画面内ダイアログ（お知らせ・確認）が開いたら内容を sink に記録して自動で閉じる。
//     - 既定は「お知らせ → 閉じる」「確認 → 進める」。ページ側で window.__dlgAnswer = false にすると確認を「やめる」で閉じる。
//     - window.__dlgAuto = false にすると自動で閉じない（ダイアログの中身を調べるテスト用）。
//   openCards(page): たたまれているカード（1〜3）をすべて開く。
async function installUi(page, sink = []) {
  await page.exposeFunction('__uiSink', (text) => { sink.push(text); });
  await page.addInitScript(() => {
    window.__dlgAuto = true;
    window.__dlgAnswer = true;
    const hook = () => {
      const d = document.getElementById('appDialog');
      if (!d) return;
      const onOpen = () => {
        if (!d.open) return;
        const mode = d.dataset.mode || 'notice';
        const text = `${mode}: ${document.getElementById('dlgTitle').textContent} | ${document.getElementById('dlgBody').innerText}`;
        window.__uiSink(text);
        if (!window.__dlgAuto) return;
        const btn = document.getElementById(mode === 'confirm' && !window.__dlgAnswer ? 'dlgCancel' : 'dlgOk');
        btn.click();
      };
      new MutationObserver(onOpen).observe(d, { attributes: true, attributeFilter: ['open'] });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hook); else hook();
  });
  return sink;
}
const openCards = (page) => page.evaluate(() => document.querySelectorAll('.card.collapsed > h3').forEach((h) => h.click()));
module.exports = { installUi, openCards };
