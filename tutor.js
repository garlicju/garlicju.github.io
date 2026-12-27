const tabs = [...document.querySelectorAll('.tabs [role="tab"]')];
const panels = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));
const sectionLinks = [...document.querySelectorAll('.section-nav a')];
const navSections = sectionLinks.map(link => document.getElementById(link.hash.slice(1)));
const tabList = document.querySelector('.tabs');
const problemPanels = document.querySelector('.problem-panels');
let activePanel = tabs.findIndex(tab => tab.getAttribute('aria-selected') === 'true');
let touchStart = null;
const disclosureControllers = new WeakMap();
let mathFitReady = false;

function selectPanel(index) {
  if (activePanel !== index && panels[activePanel]) {
    for (const details of panels[activePanel].querySelectorAll('details.disclosure')) {
      const controller = disclosureControllers.get(details);
      if (controller) controller.reset();
      else details.open = false;
    }
  }
  activePanel = index;
  for (const [position, tab] of tabs.entries()) {
    const selected = position === index;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    panels[position].hidden = !selected;
  }
  if(mathFitReady)scheduleMathFit();
  const tabBounds = tabs[index].getBoundingClientRect();
  const listBounds = tabList.getBoundingClientRect();
  if (tabBounds.left < listBounds.left || tabBounds.right > listBounds.right) {
    const offset = tabBounds.left < listBounds.left
      ? tabBounds.left - listBounds.left
      : tabBounds.right - listBounds.right;
    tabList.scrollBy({ left: offset });
  }
}

selectPanel(activePanel);

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => selectPanel(index));
  tab.addEventListener('keydown', event => {
    const destinations = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1
    };
    if (!Object.hasOwn(destinations, event.key)) return;
    event.preventDefault();
    const destination = destinations[event.key];
    selectPanel(destination);
    tabs[destination].focus();
  });
}

problemPanels.addEventListener('touchstart', event => {
  const point = event.touches[0];
  touchStart = event.touches.length === 1 && !event.target.closest('video, summary')
    ? { x: point.clientX, y: point.clientY }
    : null;
}, { passive: true });
problemPanels.addEventListener('touchcancel', () => { touchStart = null; });
problemPanels.addEventListener('touchend', event => {
  if (!touchStart) return;
  const point = event.changedTouches[0];
  const dx = point.clientX - touchStart.x;
  const dy = point.clientY - touchStart.y;
  touchStart = null;
  if (Math.abs(dx) < 45 || Math.abs(dx) < 1.4 * Math.abs(dy)) return;
  selectPanel(Math.max(0, Math.min(activePanel + (dx < 0 ? 1 : -1), tabs.length - 1)));
}, { passive: true });

let sectionUpdateFrame = 0;
let currentSection = -1;
const siteHeader = document.querySelector('.bar');

function updateHeaderHeight() {
  document.documentElement.style.setProperty('--site-header-height', `${siteHeader.getBoundingClientRect().height}px`);
}

function updateSectionLinks() {
  sectionUpdateFrame = 0;
  const page = document.scrollingElement;
  const anchorOffset = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
  // Allow for rounding when the browser lands on a section anchor.
  const reached = navSections.findLastIndex(section => section.getBoundingClientRect().top <= anchorOffset + 2);
  const atBottom = page.scrollTop > 0 && page.scrollHeight - page.scrollTop - page.clientHeight <= 1;
  const active = atBottom ? sectionLinks.length - 1 : Math.max(0, reached);
  if (active === currentSection) return;

  sectionLinks[currentSection]?.removeAttribute('aria-current');
  sectionLinks[active].setAttribute('aria-current', 'location');
  currentSection = active;
}

function scheduleSectionUpdate() {
  if (!sectionUpdateFrame) sectionUpdateFrame = requestAnimationFrame(updateSectionLinks);
}

window.addEventListener('scroll', scheduleSectionUpdate, { passive: true });
window.addEventListener('resize', scheduleSectionUpdate);
window.addEventListener('hashchange', scheduleSectionUpdate);
window.addEventListener('pageshow', scheduleSectionUpdate);
const sectionObserver = new ResizeObserver(scheduleSectionUpdate);
sectionObserver.observe(document.querySelector('main'));
const headerObserver = new ResizeObserver(() => {
  updateHeaderHeight();
  scheduleSectionUpdate();
});
headerObserver.observe(siteHeader);
updateHeaderHeight();
updateSectionLinks();

const age = document.querySelector('[data-birth-year]');
age.textContent = `${new Date().getFullYear() - Number(age.dataset.birthYear) + 1}세`;

for (const video of document.querySelectorAll('video[data-video-src]')) {
  const localSource = location.protocol === 'file:' ? video.dataset.localVideoSrc : '';
  const source = video.dataset.videoSrc || localSource;
  if (!source) continue;

  const graph = video.classList.contains('lesson-video') ? video.nextElementSibling : null;
  const placeholder = video.closest('.demo-clip')?.querySelector('[data-video-placeholder]');
  video.addEventListener('error', () => {
    video.hidden = true;
    if (placeholder) placeholder.hidden = false;
    if (graph) graph.hidden = false;
  });
  if (localSource) video.preload = 'metadata';
  video.src = source;
  video.hidden = false;
  if (placeholder) placeholder.hidden = true;
  if (graph) graph.hidden = true;
}

const touchDevice = navigator.userAgentData?.mobile
  || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const copyNotice = document.querySelector('.copy-notice');
const copiedMessage = '클립보드에 복사되었습니다';
let noticeTimer;
let notificationRegistration;
let askedForNotifications = false;

if (touchDevice && location.protocol === 'https:' && 'serviceWorker' in navigator
    && 'Notification' in window && Notification.permission !== 'denied') {
  navigator.serviceWorker.register('contact-notifications-worker.js')
    .then(registration => { notificationRegistration = registration; })
    .catch(() => {});
}

async function showPhoneCopyNotification() {
  if (!notificationRegistration?.active) return false;
  try {
    if (Notification.permission === 'default' && !askedForNotifications) {
      askedForNotifications = true;
      await Notification.requestPermission();
    }
    if (Notification.permission !== 'granted') return false;
    await notificationRegistration.showNotification(copiedMessage, { tag: 'contact-copied' });
    return true;
  } catch {
    return false;
  }
}

async function copyContact(value) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // Support local previews and browsers where the Clipboard API is unavailable.
    const focus = document.activeElement;
    const field = document.createElement('textarea');
    field.value = value;
    field.readOnly = true;
    field.style.cssText = 'position:fixed; top:0; left:0; opacity:0; font-size:16px;';
    document.body.append(field);
    try {
      field.select();
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
      focus?.focus({ preventScroll: true });
    }
  }
}

for (const control of document.querySelectorAll('[data-copy-contact]')) {
  const isPhone = control.matches('a[href^="tel:"]');
  const value = control.querySelector('span').textContent;
  if (isPhone && touchDevice) {
    control.setAttribute('aria-label', value + ' 전화 앱 열기');
    continue;
  }
  control.setAttribute('aria-label', value + ' 복사');
  control.title = '클립보드에 복사';
  control.addEventListener('click', async event => {
    event.preventDefault();
    const copied = await copyContact(value);
    if (copied && await showPhoneCopyNotification()) return;
    clearTimeout(noticeTimer);
    copyNotice.textContent = copied ? copiedMessage : '복사할 수 없습니다. 텍스트를 길게 누르거나 선택해 주세요.';
    noticeTimer = setTimeout(() => { copyNotice.textContent = ''; }, 2800);
  });
}

function drawPlot(canvas, curve, lowerY, upperY, color) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  const context = canvas.getContext('2d');
  if (!context) return;
  context.scale(pixelRatio, pixelRatio);
  const pad = 12;
  const limit = 1.12;
  const px = x => pad + (x + limit) / (2 * limit) * (width - 2 * pad);
  const py = y => pad + (upperY - y) / (upperY - lowerY) * (height - 2 * pad);

  function line(x1, y1, x2, y2, stroke) {
    context.beginPath();
    context.strokeStyle = stroke;
    context.lineWidth = 1;
    context.moveTo(px(x1), py(y1));
    context.lineTo(px(x2), py(y2));
    context.stroke();
  }
  for (const x of [-1, -.5, .5, 1]) line(x, lowerY, x, upperY, '#2e5e80');
  for (let y = Math.ceil(lowerY); y < upperY; y += 1) line(-limit, y, limit, y, '#2e5e80');
  line(-limit, 0, limit, 0, '#86acc8');
  line(0, lowerY, 0, upperY, '#86acc8');

  context.beginPath();
  context.strokeStyle = color;
  context.lineWidth = 2.5;
  context.lineCap = 'round';
  context.moveTo(px(-1), py(curve(-1)));
  for (let step = 1; step <= 100; step += 1) {
    const x = -1 + step / 50;
    context.lineTo(px(x), py(curve(x)));
  }
  context.stroke();
  context.beginPath();
  context.arc(px(0), py(0), 3, 0, 2 * Math.PI);
  context.fillStyle = '#fff';
  context.fill();
}

// Common TeX delimiters work in problem text and solutions.
if (typeof renderMathInElement === 'function') {
  renderMathInElement(problemPanels, { throwOnError: false });
}
if (typeof katex !== 'undefined') {
  for (const formula of problemPanels.querySelectorAll('[data-tex]')) {
    katex.render(formula.dataset.tex, formula, { throwOnError: false });
  }
}

// Font size scales with each reading column; only oversized KaTeX objects
// need a second pass. Retain horizontal scrolling if shrinking further would
// make a formula too small to read.
const mobileReadingLayout = matchMedia('(max-width: 819px)');
let mathFitFrame = 0;
function fitMathRatio(available, natural, fontSize) {
  if (!(available > 0 && natural > available && fontSize > 0)) return 1;
  const minimum = Math.min(1, 10 / fontSize);
  return Math.max(minimum, Math.min(1, (available - 1) / natural));
}
function fitProblemMath(panel) {
  if (!panel || panel.hidden) return;
  for (const math of panel.querySelectorAll('.katex')) {
    math.classList.remove('auto-fit-math', 'fit-scroll');
    math.style.removeProperty('--math-fit-size');
    if (!mobileReadingLayout.matches || math.closest('details:not([open])') || !math.getClientRects().length) continue;
    const display = math.closest('.katex-display');
    const block = display || math.closest('p, li, .formula-line > div, .solution-equation, .proof-equation, .equation, .problem-copy, .solution');
    if (!block) continue;
    const box = getComputedStyle(block);
    const available = block.clientWidth - (parseFloat(box.paddingLeft)||0) - (parseFloat(box.paddingRight)||0);
    if(!(available>0))continue;
    const html = math.querySelector('.katex-html');
    const natural = Math.max(math.getBoundingClientRect().width, math.scrollWidth || 0, html?.scrollWidth || 0, html?.getBoundingClientRect().width || 0);
    const fontSize = parseFloat(getComputedStyle(math).fontSize);
    const ratio = fitMathRatio(available,natural,fontSize);
    if (ratio < 1) {
      math.style.setProperty('--math-fit-size', (fontSize * ratio).toFixed(2)+'px');
      math.classList.add('auto-fit-math');
    }
    if (!display && natural * ratio > available + 1) math.classList.add('fit-scroll');
  }
}
function scheduleMathFit() {
  if (mathFitFrame) return;
  mathFitFrame=requestAnimationFrame(()=>{
    mathFitFrame=0;fitProblemMath(panels[activePanel]);
  });
}
const lastProblemWidths=new WeakMap();
const mathWidthObserver=new ResizeObserver(entries=>{
  let changed=false;
  for(const entry of entries){
    const width=entry.contentRect.width;
    if(lastProblemWidths.get(entry.target)!==width){lastProblemWidths.set(entry.target,width);changed=true;}
  }
  if(changed)scheduleMathFit();
});
for(const panel of panels)mathWidthObserver.observe(panel);
for(const details of problemPanels.querySelectorAll('details.disclosure'))details.addEventListener('toggle',scheduleMathFit);
window.addEventListener('resize',scheduleMathFit);
mobileReadingLayout.addEventListener?.('change',scheduleMathFit);
document.fonts?.ready.then(scheduleMathFit).catch(()=>{});
mathFitReady=true;
scheduleMathFit();

const plots = [
  { canvas: document.querySelector('#root-before'), curve: x => x ** 3, lower: -1.15, upper: 1.15, color: '#9bdef8' },
  { canvas: document.querySelector('#root-after'), curve: x => 3 * x ** 2, lower: -.5, upper: 3.25, color: '#c5eaff' }
];
const plotObserver = new ResizeObserver(entries => {
  for (const { target } of entries) {
    const { curve, lower, upper, color } = plots.find(plot => plot.canvas === target);
    drawPlot(target, curve, lower, upper, color);
  }
});
for (const { canvas } of plots) plotObserver.observe(canvas);


// All disclosures share one scroll-like motion: travel at a bounded speed,
// then brake smoothly over the final 18% of the time.
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const DISCLOSURE_MIN_MS = 750;
const DISCLOSURE_SPEED_CAP = 1300; // CSS pixels per second
const DISCLOSURE_BRAKE = .18;
function disclosureTiming(from, to) {
  const distance = Math.abs(to - from);
  const cruiseTime = 1 - DISCLOSURE_BRAKE;
  const averageSpeedFactor = 1 - DISCLOSURE_BRAKE / 2;
  const cruiseDistance = cruiseTime / averageSpeedFactor;
  return {
    duration: Math.max(DISCLOSURE_MIN_MS, Math.ceil(1000 * distance / (DISCLOSURE_SPEED_CAP * averageSpeedFactor))),
    offset: cruiseTime,
    middle: from + (to - from) * cruiseDistance
  };
}
for (const details of document.querySelectorAll('.problem > .disclosure, #career-details')) {
  const summary = details.querySelector(':scope > summary');
  const contents = [...details.children].filter(child => child !== summary);
  if (!summary || !contents.length || typeof details.animate !== 'function') continue;
  const reveal = document.createElement('div');
  reveal.className = 'solution-reveal';
  contents[0].before(reveal); reveal.append(...contents);
  let desired = details.open, animation = null;
  function clearAnimation() {
    const previous = animation;
    animation = null;
    if (previous) previous.cancel();
    reveal.style.height = '';
    reveal.style.overflow = '';
  }
  disclosureControllers.set(details, {
    reset() {
      clearAnimation();
      desired = false;
      details.open = false;
    }
  });
  summary.addEventListener('click', event => {
    if (reducedMotion.matches) {
      clearAnimation();
      desired = !details.open;
      return;
    }
    event.preventDefault();
    const current = details.open ? reveal.getBoundingClientRect().height : 0;
    clearAnimation();
    desired = !desired;
    if (desired) {details.open = true; if(mathFitReady)fitProblemMath(details.closest(".problem"));}
    reveal.style.height = current + 'px';
    reveal.style.overflow = 'hidden';
    const target = desired ? reveal.scrollHeight : 0;
    const opening = desired;
    if (Math.abs(target-current)<1) {
      details.open=opening;
      clearAnimation();
      return;
    }
    const timing = disclosureTiming(current,target);
    const run = opening ? reveal.animate([
      {height:current+'px',offset:0,easing:'linear'},
      // Quadratic ease-out: starts at the cruise velocity, ends at zero.
      {height:timing.middle+'px',offset:timing.offset,easing:'cubic-bezier(.333333,.666667,.666667,1)'},
      {height:target+'px',offset:1}
    ],{duration:timing.duration,easing:'linear',fill:'both'}) : reveal.animate([{height:current+'px'},{height:'0px'}],{duration:750,easing:'cubic-bezier(.333333,.666667,.666667,1)',fill:'both'});
    animation=run;
    run.onfinish=()=>{
      if(animation!==run)return;
      details.open=opening;
      clearAnimation();
    };
  });
}

// file:// has no HTTP origin/referrer. A normal hosted or localhost page
// uses YouTube's supported privacy-enhanced iframe embed.
for(const iframe of document.querySelectorAll('iframe[data-youtube-src]')){
  if(location.protocol==='http:'||location.protocol==='https:'){
    iframe.src=iframe.dataset.youtubeSrc;iframe.hidden=false;
  }else{
    const note=document.createElement('div');note.className='video-local-note';
    note.textContent='▶';note.setAttribute('role','img');note.setAttribute('aria-label','로컬 미리보기에서는 제목 옆 YouTube 링크에서 영상을 확인할 수 있습니다.');
    iframe.before(note);
  }
}


// Finish the initial scroll guard when the content introduction completes.
// Explicit navigation and user scrolling cancel it immediately in index.html.
if(window.__homeIntroScroll){
 const guard=window.__homeIntroScroll;
 guard.fix();
 requestAnimationFrame(()=>guard.fix());
 const introPanel=document.querySelector('.home-page .problems');
 if(reducedMotion.matches||!introPanel)guard.finish();
 else{
  introPanel.addEventListener('animationend',event=>{
   if(event.target===introPanel&&event.animationName==='home-intro')guard.finish();
  });
  setTimeout(()=>guard.finish(),1850);
 }
 document.fonts?.ready.then(()=>guard.fix()).catch(()=>{});
}
