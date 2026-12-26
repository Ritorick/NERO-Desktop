'use strict';
const content=document.getElementById('content'),footer=document.querySelector('footer'),footerLabel=footer.textContent;
document.getElementById('close').addEventListener('click',()=>window.neroOverlay.close());
function node(tag,text){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el}
let measureFrame=0,lastSize='';
function measure(){
 cancelAnimationFrame(measureFrame);measureFrame=requestAnimationFrame(()=>{
  // Main has no flex growth: scrollHeight is the natural height even if the monitor
  // currently forces it to shrink. Header/footer never participate in scrolling.
  const overflow=content.scrollHeight>content.clientHeight+1;
  footer.textContent=overflow?'↓ 続きあり':footerLabel;footer.setAttribute('aria-label',overflow?'画面に収まらない情報は表示欄内をスクロールしてください':footerLabel);
  const height=Math.ceil(document.querySelector('header').getBoundingClientRect().height+content.scrollHeight+footer.getBoundingClientRect().height+2);
  const width=window.innerWidth,size=width+':'+height;
  if(height>0&&size!==lastSize){lastSize=size;window.neroOverlay.reportSize(width,height)}
 })
}
window.addEventListener('resize',measure);
document.fonts?.ready.then(measure);
window.neroOverlay.onData(payload=>{
 document.body.classList.toggle('dark',payload.theme==='dark');
 document.body.classList.toggle('compact',payload.compact===true);
 const sections=Array.isArray(payload.sections)?payload.sections:[];
 const blocks=sections.map(s=>{
  const box=node('section');box.append(node('h2',s.title));
  if(!s.rows.length){box.append(node('p','表示できる情報がありません'));return box}
  const list=node('dl');for(const r of s.rows){const pair=node('div');const short={'現在の出勤者（確認可能範囲）':'出勤者（範囲内）','今月の売上（確認可能範囲）':'月売上（範囲内）','今月の販売数（確認可能範囲）':'月販売（範囲内）'};pair.append(node('dt',payload.compact&&short[r.label]?short[r.label]:r.label),node('dd',r.value));list.append(pair)}box.append(list);return box
 });
 content.replaceChildren(...(blocks.length?blocks:[node('p','表示項目を設定してください')]));lastSize='';measure()
});
