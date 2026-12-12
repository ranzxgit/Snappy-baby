import './styles/styles.css';
import { playCameraStream, requestCameraStream, stopCameraStream } from './camera';
import { filterCss } from './filters';
import { canvasToBlob, downloadStrip } from './strip';
import { setScreenVisibility } from './screens/flow';
import type { CameraFacing, DesignStyle, Filter, LayoutGeometry, LayoutName, PhotoBox, PhotoStrip, PortraitFrame, Sticker, ThemeInfo, ThemeName } from './types';
import strip1Sample from '../assets/strip1.webp';
import strip2Sample from '../assets/strip2.webp';
import strip3Sample from '../assets/strip3.webp';
import strip4Sample from '../assets/strip4.webp';

type SavePickerResult = { handle: SaveFileHandle } | { error: unknown };
type BoothStep = 'setup' | 'shoot' | 'customize' | 'done';

const boothSteps: readonly BoothStep[] = ['setup', 'shoot', 'customize', 'done'];
const boothStepLabels: Record<BoothStep, string> = {
  setup: 'Setup',
  shoot: 'Shoot',
  customize: 'Customize',
  done: 'Done',
};
function isBoothStep(value: string | undefined): value is BoothStep {
  return value === 'setup' || value === 'shoot' || value === 'customize' || value === 'done';
}

function errorProperty(error: unknown, property: 'name' | 'message'): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const value = Reflect.get(error, property);
  return typeof value === 'string' ? value : undefined;
}

function errorName(error: unknown): string | undefined {
  return errorProperty(error, 'name');
}

(()=>{
  function withTimeout<T>(task:Promise<T>,milliseconds:number,label:string):Promise<T>{return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error(label+' timed out after '+milliseconds+'ms')),milliseconds);task.then(value=>{clearTimeout(timer);resolve(value)},error=>{clearTimeout(timer);reject(error)})})}
  function $(selector:'#camera',root?:ParentNode):HTMLVideoElement;
  function $(selector:'#stripCanvas',root?:ParentNode):HTMLCanvasElement;
  function $(selector:'#retryPrint'|'#retakeLastPhoto',root?:ParentNode):HTMLButtonElement;
  function $(selector:'#shutter'|'#switchCamera'|'#flashToggle'|'#beginBooth'|'#settingsFocus'|'#themeMode'|'#faqButton'|'#closeFaq'|'#welcomeLens'|'#retryCamera'|'#backHome'|'#closePreview'|'#saveStrip'|'#shareStrip'|'#retake'|'#newStrip'|'#printSave'|'#printShare'|'#printCustomize'|'#printTakeAnother',root?:ParentNode):HTMLButtonElement;
  function $(selector:'#caption'|'#previewCaption'|'#captionTextColor'|'#dateTimeTextColor'|'#showDate'|'#showTime'|'#previewDate'|'#previewTime',root?:ParentNode):HTMLInputElement;
  function $(selector:'#photoCountSelect'|'#shotIntervalSelect',root?:ParentNode):HTMLSelectElement;
  function $<T extends Element=HTMLElement>(selector:string,root?:ParentNode):T;
  function $<T extends Element=HTMLElement>(selector:string,root:ParentNode=document):T{
    const element=root.querySelector<T>(selector);
    if(!element)throw new Error(`Required element not found: ${selector}`);
    return element;
  }
  const $$=<T extends Element=HTMLElement>(selector:string,root:ParentNode=document):T[]=>Array.from(root.querySelectorAll<T>(selector));
  const parentOf=(element:Element):HTMLElement=>{
    if(!element.parentElement)throw new Error('Expected element to have a parent.');
    return element.parentElement;
  };
  const closestOf=(element:Element,selector:string):HTMLElement=>{
    const closest=element.closest<HTMLElement>(selector);
    if(!closest)throw new Error(`Required parent not found: ${selector}`);
    return closest;
  };
  const video=$<HTMLVideoElement>('#camera'),fallback=$('#fallback'), shutter=$<HTMLButtonElement>('#shutter'), countdown=$('#countdown .countdown-number'),countdownOverlay=$('#countdown');
  let stream:MediaStream|null=null,facing:CameraFacing='user',busy=false,photos:string[]=[],stickers:Sticker[]=[],selectedTheme:ThemeName='classic',selectedFilter:Filter='bw',selectedLayout:LayoutName='strip',countdownSeconds=3,photoCount=4,shotInterval=2,flashEnabled=true,soundEnabled=false,guideEnabled=false,lightHintDismissed=false,designStyle:DesignStyle='none',capturedAt=new Date(),audioContext:AudioContext|null=null,draggedSticker=-1,customCaptionColor=false,customDateTimeColor=false,currentStep:BoothStep='setup';
  const stepper=$<HTMLElement>('#boothStepper');
  let activeSession:AbortController|null=null;
  const stepItems=Array.from(stepper.querySelectorAll<HTMLLIElement>('.stepper-step')).map(item=>{
    const step=item.dataset.step;
    const button=item.querySelector<HTMLButtonElement>('.stepper-button');
    const description=item.querySelector<HTMLElement>('.visually-hidden');
    if(!isBoothStep(step)||!button||!description)throw new Error('Invalid booth progress step markup.');
    return{item,button,description,step};
  });
  let stepPulseTimer:ReturnType<typeof setTimeout>|null=null;
  function renderStepper():void{
    const currentIndex=boothSteps.indexOf(currentStep);
    stepItems.forEach(({item,button,description,step},index)=>{
      const current=index===currentIndex,complete=index<currentIndex;
      item.classList.toggle('is-current',current);
      item.classList.toggle('is-complete',complete);
      item.classList.toggle('is-upcoming',index>currentIndex);
      if(current)item.setAttribute('aria-current','step');else item.removeAttribute('aria-current');
        const canReturnToSetup=step==='setup'&&complete&&!busy&&photos.length===0;
        button.disabled=!canReturnToSetup;
      description.textContent=`Step ${index+1} of ${boothSteps.length}: ${boothStepLabels[step]}, ${current?'current':complete?'completed':'upcoming'}`;
    });
  }
  function setCurrentStep(step:BoothStep):void{
    if(step===currentStep)return;
    const movingForward=boothSteps.indexOf(step)>boothSteps.indexOf(currentStep);
    currentStep=step;
    $('.app-shell').classList.toggle('setup-layout',step==='setup'||step==='shoot');
    stepper.style.setProperty('--stepper-delay',movingForward?'400ms':'0ms');
    renderStepper();
    if(stepPulseTimer)clearTimeout(stepPulseTimer);
    const activeStep=stepper.querySelector<HTMLLIElement>(`[data-step="${step}"]`);
    if(!activeStep)return;
    activeStep.classList.add('is-pulsing');
    stepPulseTimer=setTimeout(()=>activeStep.classList.remove('is-pulsing'),800);
  }
  function placeStepperInBooth():void{const header=$('.topbar');if(stepper.parentElement!==header)header.insertBefore(stepper,$('.top-right'))}
  renderStepper();
  stepItems.find(({step})=>step==='setup')?.button.addEventListener('click',()=>{
    if(busy||photos.length||currentStep==='setup')return;
    setCurrentStep('setup');
    $<HTMLInputElement>('input[name="studioCountdown"]:checked',$('#timingControls')).focus({preventScroll:true});
  });
  $('#beginBooth').addEventListener('click',()=>setCurrentStep('setup'));
  const themeInfo:Record<string,ThemeInfo>={classic:{name:'Classic',title:'A LITTLE MOMENT',color:'#fffefa',ink:'#48423e',accent:'#d8a69c',decoration:'♡'},pastel:{name:'Pastel',title:'LITTLE MOMENTS',color:'#f6f7fc',ink:'#3d4656',accent:'#aab9dc',decoration:'✦'},birthday:{name:'Birthday',title:'HAPPY BIRTHDAY',color:'#fff5f8',ink:'#624653',accent:'#d68fa9',decoration:'✦'},graduation:{name:'Graduation',title:'THE NEXT CHAPTER',color:'#f7f6fb',ink:'#39394c',accent:'#646488',decoration:'✧'},wedding:{name:'Wedding',title:'TO HAVE & TO HOLD',color:'#fffaf1',ink:'#665947',accent:'#c8ad7d',decoration:'❀'},halloween:{name:'Halloween',title:'SPOOKY LITTLE MOMENTS',color:'#fff5e9',ink:'#573b2d',accent:'#bd7540',decoration:'✦'},christmas:{name:'Christmas',title:'MERRY & BRIGHT',color:'#f1f8f1',ink:'#405a49',accent:'#a35c5c',decoration:'❄'},minimal:{name:'Minimalist',title:'SNAPPY BABY',color:'#fffefa',ink:'#383838',accent:'#bbb8b0',decoration:''},cream:{name:'Cream',title:'SUNDAY IN THE SUN',color:'#fbf3e6',ink:'#514638',accent:'#c7a874',decoration:'✧'},lavender:{name:'Lavender',title:'A SOFT LITTLE DAY',color:'#f5f0fb',ink:'#4f4261',accent:'#ad94ca',decoration:'✦'},sky:{name:'Sky',title:'CLOUD NINE',color:'#eff7fb',ink:'#385363',accent:'#87b7d1',decoration:'☁'},film:{name:'Film',title:'MEMORIES IN FRAME',color:'#f5f0e5',ink:'#443e34',accent:'#9c8055',decoration:'✦'},vintage:{name:'Vintage',title:'THE GOOD OLD DAYS',color:'#f4ead7',ink:'#534438',accent:'#a88557',decoration:'❧'},valentines:{name:"Valentine's",title:'LOVE YOU, ALWAYS',color:'#fff1f3',ink:'#743e50',accent:'#d78a9e',decoration:'♡'}};
  themeInfo.midnight={name:'Midnight Film',title:'MIDNIGHT MEMORIES',color:'#171415',ink:'#eadfc8',accent:'#d8b675',decoration:'✦'};
  function isThemeName(value:string|undefined):value is ThemeName{return value!==undefined&&Object.hasOwn(themeInfo,value)}
  function isFilter(value:string|undefined):value is Filter{return value!==undefined&&Object.hasOwn(filterCss,value)}
  function isLayoutName(value:string|undefined):value is LayoutName{return value==='portrait'||value==='strip'||value==='grid'||value==='wide'||value==='film'||value==='mosaic'}
  function isDesignStyle(value:string|undefined):value is DesignStyle{return value==='none'||value==='sparkles'||value==='hearts'||value==='flowers'}
  const themeButtons=$$<HTMLButtonElement>('#themes .theme-card');
  themeButtons.forEach(button=>{button.type='button';button.setAttribute('aria-pressed',String(button.classList.contains('active')))});
  $('#previewThemeChoices').remove();
  const layoutPanel=document.createElement('section');layoutPanel.className='layout-panel';layoutPanel.innerHTML='<div class="option-label">PHOTO LAYOUT · TAP TO CHANGE</div><div class="layout-picker"></div>';
  const layoutOptions=[['portrait','▯','Portrait strip'],['strip','▯','Classic strip'],['grid','▦','2 × 2 grid'],['wide','▤','Wide grid'],['film','▥','Film row'],['mosaic','▧','Mosaic']];
  $('.layout-picker',layoutPanel).innerHTML=layoutOptions.map(([id,icon,label])=>`<button type="button" class="layout-choice${id==='strip'?' active':''}" data-layout="${id}"><span>${icon}</span>${label}</button>`).join('');
  $$<HTMLButtonElement>('.layout-choice',layoutPanel).forEach(b=>{b.type='button';b.setAttribute('aria-pressed',String(b.classList.contains('active')));b.addEventListener('click',()=>{if(isLayoutName(b.dataset.layout))selectedLayout=b.dataset.layout;$$<HTMLButtonElement>('.layout-choice',layoutPanel).forEach(x=>{const active=x===b;x.classList.toggle('active',active);x.setAttribute('aria-pressed',String(active))});updateLiveFilter();renderStrip()})});
  const decoratePanel=document.createElement('section');decoratePanel.className='decorate-panel';decoratePanel.innerHTML='<div class="decorate-heading"><span class="option-label">ADD A LITTLE EXTRA</span><button class="clear-stickers" type="button">Clear stickers</button></div><div class="design-picker" aria-label="Decorative design"></div><div class="decorate-heading sticker-heading"><span class="option-label">STICKERS · DRAG TO MOVE</span></div><div class="sticker-picker" aria-label="Add a sticker"></div>';
  const designOptions=[['none','None'],['sparkles','✦ Sparkles'],['hearts','♡ Hearts'],['flowers','✿ Flowers']];
  $('.design-picker',decoratePanel).innerHTML=designOptions.map(([id,label])=>`<button type="button" class="design-choice${id==='none'?' active':''}" data-design="${id}">${label}</button>`).join('');
  [['✨','Sparkle'],['💖','Heart'],['🌼','Flower'],['🎀','Bow'],['⭐','Star'],['🧸','Bear'],['🌈','Rainbow'],['🍒','Cherries']].forEach(([emoji,label])=>{const b=document.createElement('button');b.type='button';b.className='sticker-choice';b.textContent=emoji;b.title='Add '+label;b.setAttribute('aria-label','Add '+label+' sticker');$('.sticker-picker',decoratePanel).append(b)});
  $$<HTMLButtonElement>('.sticker-choice',decoratePanel).forEach(b=>b.addEventListener('click',()=>{const emoji=b.textContent;if(!emoji)return;stickers.push({emoji,x:stickers.length%2?.78:.22,y:.11+(stickers.length%6)*.13,size:54});renderStrip()}));
  $$<HTMLButtonElement>('.design-choice',decoratePanel).forEach(b=>{b.type='button';b.setAttribute('aria-pressed',String(b.classList.contains('active')));b.addEventListener('click',()=>{if(isDesignStyle(b.dataset.design))designStyle=b.dataset.design;$$<HTMLButtonElement>('.design-choice',decoratePanel).forEach(x=>{const active=x===b;x.classList.toggle('active',active);x.setAttribute('aria-pressed',String(active))});renderStrip()})});
  $('.clear-stickers',decoratePanel).addEventListener('click',()=>{stickers=[];renderStrip()});
  const homeSettings=$('.settings'),sectionHeads=$$<HTMLElement>('.section-head',homeSettings),themeGrid=$('#themes'),filterTray=$('#filters'),captionControls=$('.customize'),previewOptions=$('.preview-options');
  $('.section-title',sectionHeads[0]).textContent='Choose a template';$('.section-note',sectionHeads[0]).textContent='Pick the frame for your strip';
  $('.section-title',sectionHeads[1]).textContent='Set the mood';$('.section-note',sectionHeads[1]).textContent='Tap a filter to preview it';
  $('.section-title',sectionHeads[2]).textContent='Add your details';$('.section-note',sectionHeads[2]).textContent='A little note for the bottom';
  const oldCaptionPanel=parentOf($<HTMLInputElement>('#previewCaption'));oldCaptionPanel.remove();const savedDatePreview=$('#datePreview'),oldDatePanel=closestOf($<HTMLInputElement>('#previewDate'),'.date-line');oldDatePanel.remove();
  const dateLine=document.createElement('div');dateLine.className='date-line';dateLine.innerHTML='<span class="option-label">DATE ON YOUR STRIP</span>';dateLine.append(savedDatePreview);
  const themeSummary=parentOf($('#previewTheme')),previewRetakes=$('.preview-retakes',previewOptions),previewActions=$('.preview-actions'),previewNote=$('.tiny-note'),textColorPanel=document.createElement('div');
  textColorPanel.className='text-color-panel';textColorPanel.innerHTML='<label class="text-color-control"><span>Caption color</span><input type="color" id="captionTextColor" value="'+themeInfo[selectedTheme].ink+'" aria-label="Choose caption text color"></label><label class="text-color-control"><span>Date &amp; time color</span><input type="color" id="dateTimeTextColor" value="'+themeInfo[selectedTheme].ink+'" aria-label="Choose date and time text color"></label>';
  previewOptions.replaceChildren(layoutPanel,sectionHeads[0],themeGrid,themeSummary,sectionHeads[1],filterTray,sectionHeads[2],captionControls,textColorPanel,dateLine,decoratePanel,previewRetakes,previewActions,previewNote);
  homeSettings.classList.remove('hidden');$('#cameraScreen').classList.add('camera-only');document.body.classList.add('camera-fit');$('.app-shell').classList.add('camera-fit');homeSettings.classList.add('studio-settings');
  homeSettings.innerHTML=`<h2 class="studio-panel-title">Settings</h2><section class="setup-group timing-group" aria-label="Countdown and timing"><div class="timing-controls" id="timingControls"><fieldset class="capture-setting countdown-setting"><legend>Countdown</legend><div class="countdown-options"><label><input class="visually-hidden" type="radio" name="studioCountdown" value="0"><span>Off</span></label><label><input class="visually-hidden" type="radio" name="studioCountdown" value="3" checked><span>3 sec</span></label><label><input class="visually-hidden" type="radio" name="studioCountdown" value="5"><span>5 sec</span></label><label><input class="visually-hidden" type="radio" name="studioCountdown" value="10"><span>10 sec</span></label></div></fieldset><div class="studio-selects"><label class="capture-setting">Number of photos<select id="photoCountSelect"><option value="2">2 photos</option><option value="4" selected>4 photos</option></select></label><label class="capture-setting">Time between shots<select id="shotIntervalSelect"><option value="1">1 second</option><option value="2" selected>2 seconds</option><option value="3">3 seconds</option></select></label></div></div></section><section class="setup-group frame-setting" aria-labelledby="frameHeading"><h3 class="setup-group-heading" id="frameHeading">Frame</h3><div id="setupFrameChoices" class="setup-frame-choices"></div></section><section class="setup-group mood-setting" aria-labelledby="moodHeading"><h3 class="setup-group-heading" id="moodHeading">Mood</h3><div id="setupMoodChoices" class="setup-mood-choices"></div></section>`;
  const oldStudioStatus=$('.camera-under .status');
  shutter.innerHTML='<span class="start-button-label">Start</span>';$('.camera-under').remove();
  const cameraStartSlot=$<HTMLElement>('#cameraStartSlot'),startSummary=document.createElement('p');
  startSummary.className='capture-summary';startSummary.id='captureSummary';startSummary.textContent='4 photos \u00b7 3s countdown \u00b7 2s apart \u00b7 or press Space';
  const cancelSessionButton=document.createElement('button');cancelSessionButton.type='button';cancelSessionButton.className='cancel-session-btn';cancelSessionButton.id='cancelSession';cancelSessionButton.hidden=true;cancelSessionButton.textContent='Cancel session';
  cameraStartSlot.append(shutter,startSummary,cancelSessionButton,oldStudioStatus);
  const studioProgress=document.createElement('section');studioProgress.className='studio-progress';studioProgress.setAttribute('aria-label','Photo strip preview');studioProgress.innerHTML='<div class="progress-row"><span class="progress-text" id="progressText" aria-live="polite" aria-atomic="true">Photo 1 of 4</span><span class="shot-progress-dots" id="shotProgressDots" aria-hidden="true"></span></div><div class="shot-dots" id="shotDots" aria-label="Live photo strip preview"></div>';
  homeSettings.classList.add('studio-settings','setup-settings-card');
  const title=document.createElement('h2');title.className='studio-panel-title';title.textContent='Settings';
  const timingGroup=$('.timing-group',homeSettings);
  homeSettings.replaceChildren(title,timingGroup,$('.frame-setting',homeSettings),$('.mood-setting',homeSettings));
  const quickFrameRow=document.createElement('div');quickFrameRow.className='setup-frame-choices';quickFrameRow.innerHTML='<button type="button" class="start-template-choice" data-theme="classic" aria-pressed="false">Classic</button><button type="button" class="start-template-choice" data-theme="minimal" aria-pressed="false">Modern</button><button type="button" class="start-template-choice" data-theme="film" aria-pressed="false">Film</button>';const homeTemplateButtons=$$<HTMLButtonElement>('.start-template-choice',quickFrameRow);homeTemplateButtons.forEach(button=>{const active=button.dataset.theme===selectedTheme;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active))});const clonedFilterTray=filterTray.cloneNode(true);if(!(clonedFilterTray instanceof HTMLElement))throw new Error('Could not clone filter controls.');const homeFilterTray=clonedFilterTray;homeFilterTray.removeAttribute('id');homeFilterTray.classList.add('start-filter-tray');const favoriteFilters:Filter[]=['original','bw','vintage','warm','soft','rose','lavender','golden'];$$<HTMLButtonElement>('.filter-chip',homeFilterTray).forEach(chip=>{if(!isFilter(chip.dataset.filter)||!favoriteFilters.includes(chip.dataset.filter)){chip.remove();return}chip.type='button';const active=chip.dataset.filter===selectedFilter;chip.classList.toggle('active',active);chip.setAttribute('aria-pressed',String(active))});$('#setupFrameChoices',homeSettings).replaceWith(quickFrameRow);$('#setupMoodChoices',homeSettings).append(homeFilterTray);
  $('#cameraScreen').append(studioProgress);$('.app-shell').classList.add('setup-layout');
  const trustLine=document.createElement('p');trustLine.className='studio-trust-line';trustLine.innerHTML='Photos stay in your browser unless you choose to download or share them. <a href="#privacyPolicyDialog" id="studioPrivacyLink" aria-haspopup="dialog">Privacy</a>';$('.footer').replaceChildren(trustLine);
  const cameraShell=$('.camera-shell'),cameraView=$<HTMLElement>('#cameraView');
  const cameraControlToolbar=$<HTMLDivElement>('.camera-overlay-controls',cameraView);cameraControlToolbar.classList.add('camera-control-toolbar');cameraControlToolbar.setAttribute('role','group');cameraView.appendChild(cameraControlToolbar);
  $$<HTMLButtonElement>('.filter-chip').forEach(button=>{button.type='button';button.setAttribute('aria-pressed',String(button.dataset.filter===selectedFilter))});
  
  const countdownChoices=$$<HTMLInputElement>('input[name="studioCountdown"]',homeSettings);
  function updateSessionSummary():void{$('#captureSummary').textContent=photoCount+' photos \u00b7 '+(countdownSeconds?countdownSeconds+'s countdown':'off countdown')+' \u00b7 '+shotInterval+'s apart \u00b7 or press Space';$('#shotCountLabel').textContent=photoCount+' shots \u00b7 '+(countdownSeconds?countdownSeconds+'s':'off')}
  function setCountdown(seconds:string):void{countdownSeconds=Number(seconds);countdownChoices.forEach(input=>{input.checked=Number(input.value)===countdownSeconds});updateSessionSummary()}
  countdownChoices.forEach(input=>input.addEventListener('change',()=>{if(input.checked)setCountdown(input.value)}));
  const photoCountSelect=$<HTMLSelectElement>('#photoCountSelect'),shotIntervalSelect=$<HTMLSelectElement>('#shotIntervalSelect'),flashToggle=$<HTMLButtonElement>('#flashToggle');
  cancelSessionButton.addEventListener('click',()=>{if(!activeSession)return;cancelSessionButton.disabled=true;cancelSessionButton.textContent='Canceling...';activeSession.abort()});
  photoCountSelect.addEventListener('change',()=>{photoCount=Number(photoCountSelect.value);updateSessionSummary();updateProgress(0)});
  shotIntervalSelect.addEventListener('change',()=>{shotInterval=Number(shotIntervalSelect.value);updateSessionSummary()});
  function setControlIcon(button:HTMLButtonElement,markup:string,label:string):void{button.innerHTML=markup;button.setAttribute('aria-label',label);button.title=label}
  const flashIconOn='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m13 2-9 12h7l-1 8 10-13h-7l1-7Z"/></svg>',flashIconOff='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m13 2-9 12h7l-1 8 10-13h-7l1-7Z"/><path d="m4 4 16 16"/></svg>';
  function updateFlashControl():void{flashToggle.setAttribute('aria-pressed',String(flashEnabled));setControlIcon(flashToggle,flashEnabled?flashIconOn:flashIconOff,flashEnabled?'Flash on':'Flash off')}
  flashToggle.addEventListener('click',()=>{flashEnabled=!flashEnabled;updateFlashControl();cameraView.classList.toggle('flash-enabled',flashEnabled);cameraShell.classList.toggle('flash-enabled',flashEnabled)});
  const guideToggle=$<HTMLButtonElement>('#guideToggle'),shotSoundToggle=$<HTMLButtonElement>('#shotSoundToggle');
  const guideIconOn='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>',guideIconOff='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 3.5 13.7 9l5.3 1.7-5.3 1.7L12 18l-1.7-5.6L5 10.7 10.3 9 12 3.5Z"/></svg>';
  guideToggle.addEventListener('click',()=>{guideEnabled=!guideEnabled;guideToggle.setAttribute('aria-pressed',String(guideEnabled));setControlIcon(guideToggle,guideEnabled?guideIconOn:guideIconOff,guideEnabled?'Hide framing guide':'Show framing guide');cameraView.classList.toggle('show-guide',guideEnabled)});setControlIcon(guideToggle,guideIconOff,'Show framing guide');
  const soundIconOn='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5ZM15 9.5a4 4 0 0 1 0 5m3-8a8 8 0 0 1 0 11"/></svg>',soundIconOff='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5ZM16 9l5 6m0-6-5 6"/></svg>';
  shotSoundToggle.addEventListener('click',()=>{soundEnabled=!soundEnabled;shotSoundToggle.setAttribute('aria-pressed',String(soundEnabled));setControlIcon(shotSoundToggle,soundEnabled?soundIconOn:soundIconOff,soundEnabled?'Sound on':'Sound off')});setControlIcon(shotSoundToggle,soundIconOff,'Sound off');
  $('#settingsFocus').addEventListener('click',()=>$<HTMLInputElement>('input[name="studioCountdown"]:checked',timingGroup).focus());
  setCountdown(String(countdownSeconds));updateProgress(0);updateFlashControl();cameraView.classList.toggle('flash-enabled',flashEnabled);cameraShell.classList.toggle('flash-enabled',flashEnabled);
  const finePointer=window.matchMedia('(hover:hover) and (pointer:fine)');cameraShell.addEventListener('pointermove',event=>{if(!finePointer.matches)return;const rect=cameraShell.getBoundingClientRect(),x=(event.clientX-rect.left)/rect.width-.5,y=(event.clientY-rect.top)/rect.height-.5;cameraShell.style.setProperty('--tilt-x',(x*2.2)+'deg');cameraShell.style.setProperty('--tilt-y',(-y*2.2)+'deg')});cameraShell.addEventListener('pointerleave',()=>{cameraShell.style.setProperty('--tilt-x','0deg');cameraShell.style.setProperty('--tilt-y','0deg')});
  function getBasePhotoFilter():string{return selectedLayout==='strip'&&selectedTheme==='classic'?'grayscale(1) contrast(1.12) brightness(.94)':selectedTheme==='midnight'?'contrast(1.08) saturate(1.1) brightness(.92)':'none'}
  function getCombinedFilter(name:Filter):string{return[getBasePhotoFilter(),filterCss[name]].filter(value=>value!=='none').join(' ')||'none'}
  function updateLiveFilter():void{video.style.setProperty('--live-filter',getCombinedFilter(selectedFilter))}
  function selectFilter(name:Filter):void{
    selectedFilter=name;
    $$<HTMLButtonElement>('.filter-chip').forEach(button=>{
      const active=button.dataset.filter===name;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    });
    $('#shotDots').dataset.mood=name;$('#previewShotDots').dataset.mood=name;
    const activeChip=$$<HTMLButtonElement>('.filter-chip',homeFilterTray).find(button=>button.dataset.filter===name);
    if(activeChip){
      const trayRect=homeFilterTray.getBoundingClientRect(),chipRect=activeChip.getBoundingClientRect();
      const scrollDelta=chipRect.left<trayRect.left?chipRect.left-trayRect.left:chipRect.right>trayRect.right?chipRect.right-trayRect.right:0;
      if(scrollDelta)homeFilterTray.scrollBy({left:scrollDelta,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
    }
    cameraView.dataset.mood=name;
    updateLiveFilter();
    if(photos.length)renderStrip();
  }

  $$<HTMLButtonElement>('.filter-chip',homeFilterTray).forEach(b=>b.addEventListener('click',()=>{if(isFilter(b.dataset.filter))selectFilter(b.dataset.filter)}));
  homeTemplateButtons.forEach(b=>b.addEventListener('click',()=>{const name=b.dataset.theme;if(!isThemeName(name))return;selectTheme(name);toast(themeInfo[name].name+' selected for your next collage')}));
  function selectTheme(name:ThemeName):void{selectedTheme=name;themeButtons.forEach(b=>{const active=b.dataset.theme===name;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active))});homeTemplateButtons.forEach(b=>{const active=b.dataset.theme===name;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active))});cameraView.dataset.frame=name;const frameStyle=name==='minimal'?'modern':name==='film'?'film':'classic';$('#shotDots').dataset.frame=frameStyle;$('#previewShotDots').dataset.frame=frameStyle;updateLiveFilter();$('#previewTheme').textContent=themeInfo[name].name;if(!customCaptionColor)$<HTMLInputElement>('#captionTextColor').value=themeInfo[name].ink;if(!customDateTimeColor)$<HTMLInputElement>('#dateTimeTextColor').value=themeInfo[name].ink;if(photos.length)renderStrip()}
  function setStatus(text:string):void{$('#status').textContent=text}
  function toast(text:string):void{const t=$('#toast');t.textContent=text;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2600)}
  let cameraAttempt=0;
  function stopCamera():void{stopCameraStream(stream);stream=null;video.srcObject=null}
  async function prepareCamera(attempt:number):Promise<boolean>{const cameraStream=await requestCameraStream(facing);if(attempt!==cameraAttempt){stopCameraStream(cameraStream);throw new Error('Camera setup was cancelled.')}stream=cameraStream;await playCameraStream(video,cameraStream,facing);if(attempt!==cameraAttempt)throw new Error('Camera setup was cancelled.');fallback.classList.add('hidden');$('#cameraStatus').textContent='LIVE';updateLiveFilter();return true}
  async function startCamera():Promise<boolean>{const attempt=++cameraAttempt;try{return await prepareCamera(attempt)}catch{if(attempt===cameraAttempt){stopCamera();$('#cameraStatus').textContent='STUDIO VIEW';fallback.classList.remove('hidden');video.classList.add('hidden')}return false}}
  const switchCamera=$<HTMLButtonElement>('#switchCamera');
  const frontCameraIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="3"/><circle cx="12" cy="10" r="2.4"/><path d="M7.5 18c.8-2.3 2.3-3.5 4.5-3.5s3.7 1.2 4.5 3.5"/></svg>',rearCameraIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="3"/><circle cx="12" cy="12.5" r="4"/><circle cx="12" cy="12.5" r="1.5"/><path d="M7 5V3h4v2"/></svg>';
  function updateSwitchCameraLabel():void{const next=facing==='user'?'rear':'front';setControlIcon(switchCamera,facing==='user'?frontCameraIcon:rearCameraIcon,'Switch to '+next+' camera')}
  updateSwitchCameraLabel();switchCamera.addEventListener('click',async()=>{facing=facing==='user'?'environment':'user';updateSwitchCameraLabel();stopCamera();await startCamera();toast(facing==='user'?'Front camera':'Rear camera')});
const shotPoses=['Smile naturally','Look just above the lens','Try a peace sign','Silly face!'];let poseCoachTimer:ReturnType<typeof setTimeout>|null=null;function showPoseSuggestion(text:string):void{const tip=$('#poseTip');$('#poseTipText').textContent=text;tip.classList.remove('is-visible');void tip.offsetWidth;tip.classList.add('is-visible');if(poseCoachTimer)clearTimeout(poseCoachTimer);poseCoachTimer=setTimeout(()=>tip.classList.remove('is-visible'),3800)}function startPoseCoach():void{showPoseSuggestion(shotPoses[0])}
  function sound(freq=880,duration=.09):void{if(!soundEnabled)return;try{audioContext=audioContext||new(window.AudioContext||window.webkitAudioContext)();const o=audioContext.createOscillator(),g=audioContext.createGain();o.connect(g);g.connect(audioContext.destination);o.frequency.value=freq;o.type='sine';g.gain.setValueAtTime(.035,audioContext.currentTime);g.gain.exponentialRampToValueAtTime(.001,audioContext.currentTime+duration);o.start();o.stop(audioContext.currentTime+duration)}catch(error){console.warn('Audio feedback is unavailable:',error)}}
  function playShutterSound():void{if(!soundEnabled)return;try{audioContext=audioContext||new(window.AudioContext||window.webkitAudioContext)();if(audioContext.state==='suspended')void audioContext.resume();const now=audioContext.currentTime,oscillator=audioContext.createOscillator(),toneGain=audioContext.createGain(),noiseBuffer=audioContext.createBuffer(1,Math.ceil(audioContext.sampleRate*.065),audioContext.sampleRate),noiseData=noiseBuffer.getChannelData(0);for(let i=0;i<noiseData.length;i++)noiseData[i]=(Math.random()*2-1)*(1-i/noiseData.length);const noise=audioContext.createBufferSource(),filter=audioContext.createBiquadFilter(),noiseGain=audioContext.createGain();noise.buffer=noiseBuffer;filter.type='lowpass';filter.frequency.setValueAtTime(2600,now);noise.connect(filter);filter.connect(noiseGain);noiseGain.connect(audioContext.destination);noiseGain.gain.setValueAtTime(.0001,now);noiseGain.gain.exponentialRampToValueAtTime(.075,now+.004);noiseGain.gain.exponentialRampToValueAtTime(.0001,now+.065);oscillator.type='triangle';oscillator.frequency.setValueAtTime(1350,now);oscillator.frequency.exponentialRampToValueAtTime(360,now+.055);oscillator.connect(toneGain);toneGain.connect(audioContext.destination);toneGain.gain.setValueAtTime(.0001,now);toneGain.gain.exponentialRampToValueAtTime(.04,now+.003);toneGain.gain.exponentialRampToValueAtTime(.0001,now+.06);noise.start(now);noise.stop(now+.07);oscillator.start(now);oscillator.stop(now+.065)}catch(error){console.warn('Shutter sound is unavailable:',error)}}
  function wait(ms:number):Promise<void>{
    const skipPrintDelay=document.body.classList.contains('is-printing')&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return new Promise(resolve=>setTimeout(resolve,skipPrintDelay?0:ms));
  }
  function waitForSession(ms:number,signal:AbortSignal):Promise<void>{return new Promise((resolve,reject)=>{if(signal.aborted){reject(new DOMException('Session canceled.','AbortError'));return}const finish=()=>{signal.removeEventListener('abort',cancel);resolve()},timer=setTimeout(finish,ms),cancel=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);reject(new DOMException('Session canceled.','AbortError'))};signal.addEventListener('abort',cancel,{once:true})})}
  function runPrintFeed():Promise<void>{
    const paper=$('.print-paper'),reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    paper.style.removeProperty('clip-path');
    if(reducedMotion){
      paper.style.transform='rotate(-2deg)';
      printTitle.textContent='Your little keepsake is ready.';
      printSubtitle.textContent='Fresh from the booth, just for you.';
      printTheater.classList.add('print-complete');
      printStatus.textContent='Your photo strip is ready';
      setCurrentStep('done');
      return Promise.resolve();
    }
    const beats:[number,number][]=[[0,-100],[.12,-100],[.2,-82],[.28,-82],[.38,-58],[.46,-58],[.57,-34],[.65,-34],[.76,-12],[.86,3],[.93,-1],[1,0]],start=performance.now(),duration=3600;
    return new Promise<void>(resolve=>{
      const frame:FrameRequestCallback=now=>{
        const time=Math.min(1,(now-start)/duration);
        let index=1;
        while(index<beats.length-1&&time>beats[index][0])index++;
        const [startTime,startY]=beats[index-1],[endTime,endY]=beats[index],segment=(time-startTime)/(endTime-startTime),ease=segment*segment*(3-2*segment);
        paper.style.transform='translateY('+((startY+(endY-startY)*ease).toFixed(2))+'%)';
        if(time<1)requestAnimationFrame(frame);
        else{paper.style.transform='rotate(-2deg)';resolve()}
      };
      requestAnimationFrame(frame);
    });
  }
  function tick(n:number):void{countdown.textContent=String(n);countdownOverlay.classList.remove('show');void countdownOverlay.offsetWidth;countdownOverlay.classList.add('show');const view=$('#cameraView');view.classList.remove('countdown-shake');void view.offsetWidth;view.classList.add('countdown-shake');setTimeout(()=>view.classList.remove('countdown-shake'),420);sound(n===0?1050:640,.11)}
  function fireFlash(){if(!flashEnabled)return;const flash=$('#flash');flash.classList.remove('fire');void flash.offsetWidth;flash.classList.add('fire')}
  const photoThumbnailCache=new Map<string,HTMLCanvasElement>();
  const photoZoom=$<HTMLDivElement>('#photoZoom'),photoZoomImage=$<HTMLImageElement>('#photoZoomImage'),retakeZoomPhoto=$<HTMLButtonElement>('#retakeZoomPhoto');
  let zoomedPhotoIndex=-1,photoZoomReturnFocus:HTMLElement|null=null;
  function closePhotoZoom(restoreFocus=true):void{if(photoZoom.hidden)return;photoZoom.hidden=true;zoomedPhotoIndex=-1;if(restoreFocus)photoZoomReturnFocus?.focus({preventScroll:true});photoZoomReturnFocus=null}
  function openPhotoZoom(src:string,index:number,trigger:HTMLElement):void{if(busy)return;zoomedPhotoIndex=index;photoZoomReturnFocus=trigger;photoZoomImage.src=src;photoZoomImage.alt='Enlarged preview of photo '+(index+1);photoZoom.hidden=false;$('#closePhotoZoom').focus()}
  $('#closePhotoZoom').addEventListener('click',()=>closePhotoZoom());
  retakeZoomPhoto.addEventListener('click',()=>{const index=zoomedPhotoIndex;closePhotoZoom(false);if(index>=0){setCurrentStep('shoot');void session(index)}});
  photoZoom.addEventListener('click',event=>{if(event.target===photoZoom)closePhotoZoom()});
  photoZoom.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closePhotoZoom();return}if(event.key!=='Tab')return;const controls=Array.from(photoZoom.querySelectorAll<HTMLButtonElement>('button:not([disabled])')),first=controls[0],last=controls[controls.length-1];if(!first||!last)return;if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}});
  function updateProgress(n:number):void{
    const currentIndex=n<photoCount&&photos.length===n?n:-1;
    $('#progressText').textContent=n<photoCount?'Photo '+Math.min(n+1,photoCount)+' of '+photoCount:'All '+photoCount+' photos captured';
    const progressDots=$('#shotProgressDots');
    progressDots.replaceChildren(...Array.from({length:photoCount},(_,index)=>{
      const dot=document.createElement('i');
      dot.className='shot-progress-dot'+(Boolean(photos[index])?' is-filled':'')+(index===currentIndex?' is-current':'');
      return dot;
    }));
    [$('#shotDots'),$('#previewShotDots')].forEach(thumbs=>{
      thumbs.style.setProperty('--shot-count',String(photoCount));
      thumbs.style.setProperty('--preview-filter',getCombinedFilter(selectedFilter));
      thumbs.dataset.frame=selectedTheme==='minimal'?'modern':selectedTheme==='film'?'film':'classic';
      thumbs.dataset.mood=selectedFilter;
      thumbs.replaceChildren(...Array.from({length:photoCount},(_,index)=>{
        const captured=Boolean(photos[index]),current=index===currentIndex&&!captured,thumb=document.createElement('button');
        thumb.type='button';
        thumb.className='shot-thumbnail'+(captured?' captured':'')+(current?' is-current':'');
        thumb.disabled=!captured||busy;
        thumb.setAttribute('aria-label',captured?'View photo '+(index+1)+' enlarged':current?'Photo '+(index+1)+' of '+photoCount+', current':'Photo '+(index+1)+' of '+photoCount+', waiting');
        thumb.title=captured?'Enlarge photo '+(index+1):'Photo '+(index+1)+' of '+photoCount;
        if(captured){thumb.setAttribute('aria-haspopup','dialog');thumb.setAttribute('aria-controls','photoZoom')}
        if(photos[index]){
          const cachedThumbnail=photoThumbnailCache.get(photos[index]!);
          if(cachedThumbnail){const image=document.createElement('canvas');image.className='shot-thumbnail-image';image.width=cachedThumbnail.width;image.height=cachedThumbnail.height;const context=image.getContext('2d');if(context)context.drawImage(cachedThumbnail,0,0);thumb.append(image)}
          else{const image=document.createElement('img');image.addEventListener('error',()=>console.error('[booth error] thumbnail failed',{index:index+1,src:photos[index]}),{once:true});image.src=photos[index]!;image.alt='';thumb.append(image)}
          const retakeLabel=document.createElement('span');
          retakeLabel.className='retake-slot-label';
          retakeLabel.textContent='Retake this one';
          thumb.append(retakeLabel);
        }else{
          const number=document.createElement('span');
          number.className='shot-number';
          number.textContent=String(index+1).padStart(2,'0');
          thumb.append(number);
        }
        thumb.addEventListener('click',()=>{const source=photos[index];if(captured&&source)openPhotoZoom(source,index,thumb)});
        return thumb;
      }));
    });
  }
  function requireCanvasContext(canvas:HTMLCanvasElement):CanvasRenderingContext2D{const context=canvas.getContext('2d');if(!context)throw new Error('A 2D canvas context is not available.');return context}
  async function capture():Promise<string>{
    const canvas=document.createElement('canvas'),width=video.videoWidth||800,height=video.videoHeight||1000;
    canvas.width=width;canvas.height=height;const context=requireCanvasContext(canvas);
    if(video.videoWidth){if(facing==='user'){context.translate(width,0);context.scale(-1,1)}context.drawImage(video,0,0,width,height)}else{const background=context.createLinearGradient(0,0,width,height);background.addColorStop(0,'#ead8ce');background.addColorStop(.56,'#f5e6dc');background.addColorStop(1,'#cad8cf');context.fillStyle=background;context.fillRect(0,0,width,height);context.fillStyle='#f3eee5';context.beginPath();context.ellipse(width*.5,height*.85,width*.34,height*.35,0,0,Math.PI*2);context.fill();context.fillStyle='#d5a087';context.beginPath();context.ellipse(width*.5,height*.39,width*.18,height*.2,0,0,Math.PI*2);context.fill();context.fillStyle='#44352f';context.beginPath();context.ellipse(width*.5,height*.3,width*.2,height*.14,Math.PI,0,Math.PI);context.fill();context.fillStyle='#f4f0e7';context.fillRect(width*.42,height*.57,width*.16,height*.16)}
    const thumbnail=document.createElement('canvas');thumbnail.width=320;thumbnail.height=400;const thumbnailContext=requireCanvasContext(thumbnail);thumbnailContext.drawImage(canvas,0,0,thumbnail.width,thumbnail.height);
    const blob=await withTimeout(new Promise<Blob>((resolve,reject)=>{try{canvas.toBlob(result=>result?resolve(result):reject(new Error('The captured photo could not be encoded.')),'image/jpeg',.9)}catch(error){reject(error)}}),8000,'Photo capture');
    const source=URL.createObjectURL(blob);photoThumbnailCache.set(source,thumbnail);void loadPhoto(source,blob).catch(error=>console.error('[booth error] background photo decode',error));
    return source;
  }
  async function showPrintTheater():Promise<void>{
    const theater=$('#printTheater'),paper=$('.print-paper'),title=$('.print-title h2'),subtitle=$('.print-title p'),printStatus=$<HTMLElement>('#printStatus');
    $('.preview-card',$('#previewModal')).scrollTop=0;
    paper.classList.remove('released');
    paper.style.setProperty('clip-path','inset(0 0 100% 0 round 2px)','important');
    paper.style.transform='';paper.style.filter='';
    paper.style.removeProperty('--paper-shadow-y');paper.style.removeProperty('--paper-shadow-blur');paper.style.removeProperty('--paper-shadow-alpha');
    title.classList.remove('print-ready-title');subtitle.classList.remove('print-ready-subtitle');
    title.textContent='Making your keepsake';subtitle.textContent='Your photos are on their way.';
    const stripCanvas=$<HTMLCanvasElement>('#stripCanvas'),printStage=$('.strip-stage');
    theater.classList.remove('feeding','printed','released','print-complete','has-error');
    $('#printErrorActions').hidden=true;
    theater.classList.add('open','processing');theater.setAttribute('aria-hidden','false');
    document.body.classList.add('is-printing');
    printStatus.textContent='Developing your strip…';
    title.textContent='Developing your strip…';subtitle.textContent='Your photos are on their way.';
    $('.print-paper',theater).replaceChildren(stripCanvas);
    const renderTask=renderStrip();
    theater.classList.remove('processing');theater.classList.add('feeding');
    const feedTask=runPrintFeed();
    try{
      await withTimeout(Promise.all([renderTask,feedTask]),8000,'Preparing your keepsake');
      if(renderError)throw renderError;
    }catch(error){
      console.error('[booth error] Preparing your keepsake failed',error);
      theater.classList.remove('feeding','processing','printed','released','print-complete');theater.classList.add('has-error');
      title.textContent='We couldn’t finish your strip.';subtitle.textContent='Your captured photos are safe. Try again or retake the last photo.';
      printStatus.textContent='Your strip needs another moment. Your photos are safe.';setStatus('Your photos are safe. Try again or retake the last photo.');
      $('#printErrorActions').hidden=false;return;
    }
    theater.classList.remove('feeding');theater.classList.add('printed','released');
    paper.classList.add('released');await wait(620);
    title.textContent='Your little keepsake is ready.';subtitle.textContent='Fresh from the booth, just for you.';
    title.classList.add('print-ready-title');subtitle.classList.add('print-ready-subtitle');
    await wait(420);theater.classList.add('print-complete');setStatus('');printStatus.textContent='Your photo strip is ready';
  }
  // Keep countdown, capture, retakes, and the print handoff on one flow.
  async function session(retakeIndex?:number):Promise<void>{
    if(busy)return;
    const targetIndex=retakeIndex??0,retaking=retakeIndex!==undefined&&Number.isInteger(targetIndex)&&targetIndex>=0&&targetIndex<photos.length;
    if(retakeIndex!==undefined&&!retaking)return;
    if(retaking){
      $('#previewModal').classList.remove('open');
      $('.strip-stage').appendChild($('#stripCanvas'));
      const theater=$('#printTheater');
      theater.classList.remove('open','processing','feeding','printed','released','print-complete');
      theater.setAttribute('aria-hidden','true');
      document.body.classList.remove('is-printing');
      setCurrentStep('shoot');
    }
    busy=true;activeSession=new AbortController();const sessionSignal=activeSession.signal;setStartState(retaking?'Retaking...':'Starting...',retaking?'Retaking a photo':'Photo session starting');
    cancelSessionButton.hidden=false;cancelSessionButton.disabled=false;cancelSessionButton.textContent='Cancel session';
    const captureOptions=[...timingGroup.querySelectorAll<HTMLInputElement|HTMLSelectElement>('input,select'),flashToggle,guideToggle,shotSoundToggle,$<HTMLButtonElement>('#switchCamera')];
    const setCaptureControls=(disabled:boolean):void=>captureOptions.forEach(control=>control.disabled=disabled);
    setCaptureControls(true);
    if(!retaking){clearCapturedPhotos();stripBlobCache=null;stickers=[]}
    shutter.disabled=true;updateProgress(retaking?targetIndex:0);
    try{
      if(!stream){if(!await startCamera())throw new Error('The camera could not be restarted.');startLightingCheck()}
      for(let seconds=countdownSeconds;seconds>=1;seconds--){setStatus('Photo in '+seconds+'...');setStartState(seconds+'...','Countdown '+seconds);tick(seconds);await waitForSession(1000,sessionSignal)}
      $('#countdown').classList.remove('show');
      const shots=retaking?[targetIndex]:Array.from({length:photoCount},(_,index)=>index);
      for(let shot=0;shot<shots.length;shot++){
        const index=shots[shot];
        if(index===undefined)continue;
        showPoseSuggestion(shotPoses[index%shotPoses.length]);
        setStatus('Taking photo '+(index+1)+' of '+photoCount+'...');setStartState('Taking...','Taking photo '+(index+1)+' of '+photoCount);
        fireFlash();playShutterSound();if('vibrate'in navigator)navigator.vibrate(30);
        await waitForSession(45,sessionSignal);
        const image=await capture();
        if(sessionSignal.aborted){disposePhoto(image);throw new DOMException('Session canceled.','AbortError')}
        if(retaking){const previous=photos[index];if(previous)disposePhoto(previous);photos[index]=image}else photos.push(image);
        updateProgress(retaking?index+1:shot+1);
        if(!retaking&&shot<shots.length-1){
          for(let seconds=shotInterval;seconds>0;seconds--){setStatus('Photo '+(index+1)+' saved. Next in '+seconds+' seconds.');setStartState('Next '+seconds+'s','Next photo in '+seconds+' seconds');await waitForSession(1000,sessionSignal)}
        }
      }
      cancelSessionButton.hidden=true;
      stopLightingCheck();stopCamera();video.style.removeProperty('--live-filter');
      capturedAt=new Date();
      setStatus(retaking?'Photo retaken. Preparing your keepsake...':'Preparing your keepsake...');setStartState('Developing...','Developing photo strip');
      $('#progressText').textContent='All '+photoCount+' photos captured';
      await showPrintTheater();
    }catch(error){
      $('#countdown').classList.remove('show');
      if(sessionSignal.aborted){setStatus(retaking?'Retake canceled. Your photos are safe.':'Session canceled. Your captured photos are safe.')}
      else{console.error('Photobooth session failed:',error);setStatus('That shot did not finish. Please try again.');toast('The photo session was interrupted. Please try again.')}
    }finally{
      cancelSessionButton.hidden=true;cancelSessionButton.disabled=false;cancelSessionButton.textContent='Cancel session';
      setCaptureControls(false);busy=false;shutter.disabled=false;setStartState('Start','Start photo session');if(activeSession?.signal===sessionSignal)activeSession=null;updateProgress(photos.length);
    }
  }
  shutter.addEventListener('click',()=>{setCurrentStep('shoot');void session()});
  function setStartState(label:string,accessibleLabel:string):void{const text=shutter.querySelector<HTMLElement>('.start-button-label');if(text)text.textContent=label;else shutter.textContent=label;shutter.setAttribute('aria-label',accessibleLabel)}
  const isEditingTarget=(target:EventTarget|null):boolean=>target instanceof HTMLElement&&(target.isContentEditable||Boolean(target.closest('input,textarea,select,[contenteditable="true"]')));
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&busy){event.preventDefault();if(!cancelSessionButton.disabled)cancelSessionButton.click();return}
    if(isEditingTarget(event.target)||event.altKey||event.ctrlKey||event.metaKey||(!shortcutsPopover.hidden)||(!photoZoom.hidden)||$('#boothApp').classList.contains('hidden')||$('#printTheater').classList.contains('open'))return;
    if($('#previewModal').classList.contains('open')&&event.key===' ')return;
    if(event.key===' '){
      if(event.repeat||event.target instanceof HTMLButtonElement)return;
      event.preventDefault();
      if(!busy){setCurrentStep('shoot');void session()}
    }else if(event.key.toLowerCase()==='r'){
      if(photos.length&&!busy)void session(Math.min(photoCount,photos.length)-1);
    }else if(event.key.toLowerCase()==='f'){
      if(!busy)flashToggle.click();
    }else if(event.key==='ArrowRight'||event.key==='ArrowLeft'){
      const moods:Filter[]=['bw','vintage','warm','soft','rose','lavender','golden','original'];
      const current=moods.indexOf(selectedFilter),step=event.key==='ArrowRight'?1:-1;
      event.preventDefault();
      selectFilter(moods[(current+step+moods.length)%moods.length]??'original');
    }
  });
  let lightingCheckTimer:ReturnType<typeof setInterval>|null=null;
  const lightingSample=document.createElement('canvas');lightingSample.width=24;lightingSample.height=18;
  function checkCameraBrightness():void{
    if(!stream||video.readyState<2||!video.videoWidth||lightHintDismissed)return;
    try{
      const context=lightingSample.getContext('2d');
      if(!context)throw new Error('A lighting sample context is unavailable.');
      context.drawImage(video,0,0,lightingSample.width,lightingSample.height);
      const pixels=context.getImageData(0,0,lightingSample.width,lightingSample.height).data;
      let total=0;
      for(let index=0;index<pixels.length;index+=4)total+=pixels[index]!*0.2126+pixels[index+1]!*0.7152+pixels[index+2]!*0.0722;
      $('#lightHint').classList.toggle('hidden',total/(pixels.length/4)>48);
    }catch(error){console.warn('Could not check camera brightness:',error)}
  }
  function startLightingCheck():void{if(lightingCheckTimer)clearInterval(lightingCheckTimer);checkCameraBrightness();lightingCheckTimer=setInterval(checkCameraBrightness,1800)}
  function stopLightingCheck():void{if(lightingCheckTimer)clearInterval(lightingCheckTimer);lightingCheckTimer=null;$('#lightHint').classList.add('hidden')}
  $('#dismissLightHint').addEventListener('click',()=>{lightHintDismissed=true;$('#lightHint').classList.add('hidden')});
  updateLiveFilter();cameraView.dataset.frame='classic';cameraView.dataset.mood=selectedFilter;
  themeButtons.forEach(b=>b.addEventListener('click',()=>{const theme=b.dataset.theme;if(isThemeName(theme))selectTheme(theme)}));
  $$<HTMLButtonElement>('#filters .filter-chip').forEach(b=>b.addEventListener('click',()=>{if(isFilter(b.dataset.filter))selectFilter(b.dataset.filter)}));
  let renderVersion=0,renderPromise=Promise.resolve(),renderError:unknown=null;
  type DecodedPhoto=HTMLImageElement|ImageBitmap;
  const photoImageCache=new Map<string,Promise<DecodedPhoto>>();
  function loadPhoto(src:string,blob?:Blob):Promise<DecodedPhoto>{
    const cached=photoImageCache.get(src);if(cached)return cached;
    const imagePromise:Promise<DecodedPhoto>=(async()=>{
      if(blob&&'createImageBitmap'in window){
        const bitmapPromise=createImageBitmap(blob);
        try{return await withTimeout(bitmapPromise,3200,'Photo bitmap decode')}
        catch(error){console.warn('Bitmap decode failed; using image fallback.',error);void bitmapPromise.then(bitmap=>bitmap.close(),()=>{})}
      }
      return withTimeout(new Promise<HTMLImageElement>((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('Could not load captured photo.'));image.src=src}),4300,'Photo image decode');
    })();
    const logged=imagePromise.catch(error=>{photoImageCache.delete(src);console.error('[booth error] photo decode rejected',error);throw error});
    photoImageCache.set(src,logged);return logged;
  }
  function disposePhoto(src:string):void{const imagePromise=photoImageCache.get(src);if(imagePromise)void imagePromise.then(image=>{if(image instanceof ImageBitmap)image.close()}).catch(()=>{});photoImageCache.delete(src);photoThumbnailCache.delete(src);if(src.startsWith('blob:'))URL.revokeObjectURL(src)}
  function clearCapturedPhotos():void{photos.forEach(disposePhoto);photos=[]}
  function portraitFrame():PortraitFrame{const photoWidth=340,photoHeight=222,gap=12,padding=24,stackHeight=photoCount*photoHeight+Math.max(0,photoCount-1)*gap,width=photoWidth+padding*2,height=padding+stackHeight+padding;return{x:(1080-width)/2,y:(1350-height)/2,width,height,photoWidth,photoHeight,gap,padding,stackHeight}}
function layoutGeometry():LayoutGeometry {
  const boxes:PhotoBox[]=[];
  let w:number;
  if(selectedLayout==='portrait'){
    const frame=portraitFrame();
    w=1080;
    for(let i=0;i<photoCount;i++)boxes.push({x:frame.x+frame.padding,y:frame.y+frame.padding+i*(frame.photoHeight+frame.gap),w:frame.photoWidth,h:frame.photoHeight});
    return{w,h:1350,boxes};
  }
  if(photoCount===2){
    if(selectedLayout==='strip'){
      w=640;boxes.push({x:20,y:20,w:600,h:800},{x:20,y:840,w:600,h:800});
    }else if(selectedLayout==='film'){
      w=960;boxes.push({x:180,y:112,w:276,h:360},{x:504,y:112,w:276,h:360});
    }else if(selectedLayout==='mosaic'){
      w=1040;boxes.push({x:72,y:112,w:552,h:576},{x:640,y:210,w:328,h:380});
    }else{
      const pw=396,ph=592;w=960;boxes.push({x:64,y:112,w:pw,h:ph},{x:64+pw+24,y:112,w:pw,h:ph});
    }
  }else if(selectedLayout==='grid'){
    w=960;const x=64,pw=396,ph=592,gap=24,top=112;
    for(let i=0;i<4;i++)boxes.push({x:x+(i%2)*(pw+gap),y:top+Math.floor(i/2)*(ph+gap),w:pw,h:ph});
  }else if(selectedLayout==='strip'){
    const top=20,pw=600,ph=800,gap=20;w=640;
    for(let i=0;i<4;i++)boxes.push({x:20,y:top+i*(ph+gap),w:pw,h:ph});
  }else if(selectedLayout==='film'){
    w=1344;const pw=276;
    for(let i=0;i<4;i++)boxes.push({x:72+i*300,y:112,w:pw,h:360});
  }else if(selectedLayout==='mosaic'){
    w=1040;boxes.push({x:72,y:112,w:552,h:576});
    for(let i=0;i<3;i++)boxes.push({x:640,y:120+i*192,w:328,h:176});
  }else{
    w=1040;const pw=444,ph=288;
    for(let i=0;i<4;i++)boxes.push({x:72+(i%2)*452,y:112+Math.floor(i/2)*(ph+24),w:pw,h:ph});
  }
  const photoBottom=Math.max(...boxes.map(box=>box.y+box.h));
  const bottomPadding=selectedLayout==='strip'?20:14;
  return{w,h:photoBottom+bottomPadding,boxes};
}
function drawPaper(ctx:CanvasRenderingContext2D,w:number,h:number,theme:ThemeInfo):void{if(selectedLayout==='strip'&&selectedTheme==='classic'){const gradient=ctx.createLinearGradient(0,0,w,h);gradient.addColorStop(0,'#080807');gradient.addColorStop(.5,'#171613');gradient.addColorStop(1,'#050504');ctx.fillStyle=gradient;ctx.fillRect(0,0,w,h);ctx.save();for(let i=0;i<2600;i++){const x=(i*127+31)%w,y=(i*211+17)%h;ctx.globalAlpha=(i%4===0?.11:.045);ctx.fillStyle=i%2?'#e8e1ce':'#79756b';ctx.fillRect(x,y,i%9===0?2:1,1)}ctx.restore();return}if(selectedLayout==='portrait'){const gradient=ctx.createLinearGradient(0,0,w,h);gradient.addColorStop(0,'#a9c1da');gradient.addColorStop(.48,'#91afd0');gradient.addColorStop(1,'#7899bf');ctx.fillStyle=gradient;ctx.fillRect(0,0,w,h);ctx.save();for(let i=0;i<1500;i++){const x=(i*127+31)%w,y=(i*211+17)%h;ctx.globalAlpha=(i%3===0?.055:.028);ctx.fillStyle=i%2?'#f5f4eb':'#405d80';ctx.fillRect(x,y,i%7===0?2:1,1)}ctx.globalAlpha=.11;ctx.strokeStyle='#eaf1f7';ctx.lineWidth=2;[.18,.52,.84].forEach(ratio=>{ctx.beginPath();ctx.moveTo(0,h*ratio);ctx.lineTo(w,h*ratio+3);ctx.stroke()});ctx.globalAlpha=.16;ctx.strokeStyle='#526f92';ctx.lineWidth=24;ctx.strokeRect(12,12,w-24,h-24);ctx.restore();return}const midnight=selectedTheme==='midnight',gradient=ctx.createLinearGradient(0,0,w,h);gradient.addColorStop(0,midnight?'#100f10':'#f1efe8');gradient.addColorStop(1,midnight?'#251819':'#e8e6df');ctx.fillStyle=gradient;ctx.fillRect(0,0,w,h);ctx.save();ctx.globalAlpha=midnight ? .08 : .025;ctx.fillStyle=midnight?'#eadfc8':'#526a86';for(let i=0;i<56;i++){const x=(i*97+23)%w,y=(i*193+41)%h;ctx.fillRect(x,y,1.5,1.5)}ctx.globalAlpha=midnight ? .65 : .28;ctx.strokeStyle=midnight?'#b89a62':'#7286a0';ctx.lineWidth=1;ctx.strokeRect(14.5,14.5,w-29,h-29);ctx.restore()}
  function drawPortraitFrame(ctx:CanvasRenderingContext2D):void{const frame=portraitFrame();ctx.save();ctx.shadowColor='rgba(36,31,24,.28)';ctx.shadowBlur=32;ctx.shadowOffsetY=22;ctx.fillStyle='#24221f';ctx.fillRect(frame.x,frame.y,frame.width,frame.height);ctx.shadowColor='transparent';ctx.shadowBlur=0;ctx.shadowOffsetY=0;ctx.fillStyle='#eee4cf';ctx.fillRect(frame.x+7,frame.y+7,frame.width-14,frame.height-14);ctx.strokeStyle='#9a8567';ctx.lineWidth=1;ctx.strokeRect(frame.x+10.5,frame.y+10.5,frame.width-21,frame.height-21);ctx.restore()}function drawFrameHeader(ctx:CanvasRenderingContext2D,w:number,theme:ThemeInfo,boxes:PhotoBox[]):void{if(selectedLayout==='portrait'||(selectedLayout==='strip'&&selectedTheme==='classic'))return;const midnight=selectedTheme==='midnight',ink=midnight?'#eadfc8':'#58769b';ctx.save();ctx.textBaseline='alphabetic';ctx.textAlign='left';ctx.fillStyle=ink;ctx.font='700 34px "IBM Plex Sans",sans-serif';ctx.fillText('SNAPPY BABY',64,53);ctx.fillStyle=midnight?'#d8b675':'#6d7f96';ctx.font='500 12px "IBM Plex Sans",sans-serif';ctx.fillText(midnight?'PHOTOBOOTH':'SELF PHOTO STUDIO',66,76);ctx.textAlign='right';ctx.font='500 10px "IBM Plex Sans",sans-serif';ctx.fillStyle=midnight?'#d8b675':'#71839a';ctx.fillText(midnight?'MIDNIGHT MEMORIES':'FOUR CUTS  ·  NO. 04',w-64,64);let centers=[];if(selectedLayout==='strip')centers=boxes.map(b=>({y:b.y+b.h/2,top:b.y}));else if(selectedLayout==='film'||selectedLayout==='mosaic')centers=[{y:boxes[0].y+boxes[0].h/2,top:boxes[0].y}];else if(photoCount===2)centers=boxes.map(b=>({y:b.y+b.h/2,top:b.y}));else centers=[0,2].map(i=>({y:boxes[i].y+boxes[i].h/2,top:boxes[i].y}));for(const row of centers){for(const side of ['left','right']){const sideX=midnight?(side==='left'?38:w-38):(side==='left'?24:w-24);ctx.save();ctx.translate(sideX,row.y);ctx.rotate(side==='left'?-Math.PI/2:Math.PI/2);ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=midnight?'#c8ad7b':'#617a99';ctx.font='500 12px "IBM Plex Sans",sans-serif';ctx.fillText(midnight?'MIDNIGHT MEMORIES · SNAPPY BABY':'SNAPPY BABY · CELEBRATE EVERYDAY',0,0);ctx.restore();ctx.fillStyle=ink;ctx.font='700 12px "IBM Plex Sans",sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(midnight?'✦':'◆',sideX,row.top+12)}}ctx.restore()}
  function drawPhotoFrame(ctx:CanvasRenderingContext2D,x:number,y:number,w:number,h:number,theme:ThemeInfo):void{ctx.save();if(selectedLayout==='strip'&&selectedTheme==='classic'){ctx.strokeStyle='#34322d';ctx.lineWidth=2;ctx.strokeRect(x+1,y+1,w-2,h-2)}else if(selectedLayout==='portrait'){ctx.fillStyle='#d6c7a9';ctx.fillRect(x-4,y-4,w+8,h+8);ctx.strokeStyle='#88795f';ctx.lineWidth=1;ctx.strokeRect(x-3.5,y-3.5,w+7,h+7)}else{ctx.fillStyle=selectedTheme==='midnight'?'#070707':'#fbfaf6';ctx.fillRect(x-2,y-2,w+4,h+4)}ctx.restore()}
  function drawMidnightDoodles(ctx:CanvasRenderingContext2D,w:number,boxes:PhotoBox[]):void{const rows:number[]=[];for(const b of boxes){const y=Math.round((b.y+b.h/2)/16)*16;if(!rows.includes(y))rows.push(y)}ctx.save();ctx.strokeStyle='#eee8dc';ctx.lineWidth=2.2;ctx.lineCap='round';ctx.lineJoin='round';ctx.globalAlpha=.92;const star=(x:number,y:number,r:number):void=>{ctx.beginPath();for(let i=0;i<10;i++){const a=-Math.PI/2+i*Math.PI/5,rr=i%2?r*.42:r;ctx[i?'lineTo':'moveTo'](x+Math.cos(a)*rr,y+Math.sin(a)*rr)}ctx.closePath();ctx.stroke()};const heart=(x:number,y:number,r:number):void=>{ctx.beginPath();ctx.moveTo(x,y+r*.42);ctx.bezierCurveTo(x-r*1.2,y-r*.2,x-r*.65,y-r,x,y-r*.35);ctx.bezierCurveTo(x+r*.65,y-r,x+r*1.2,y-r*.2,x,y+r*.42);ctx.stroke()};const butterfly=(x:number,y:number,r:number):void=>{ctx.beginPath();ctx.ellipse(x-r*.45,y-r*.2,r*.43,r*.62,-.6,0,Math.PI*2);ctx.ellipse(x+r*.45,y-r*.2,r*.43,r*.62,.6,0,Math.PI*2);ctx.moveTo(x,y-r*.5);ctx.lineTo(x,y+r*.55);ctx.moveTo(x,y-r*.35);ctx.quadraticCurveTo(x-r*.45,y-r*.8,x-r*.6,y-r*.58);ctx.moveTo(x,y-r*.35);ctx.quadraticCurveTo(x+r*.45,y-r*.8,x+r*.6,y-r*.58);ctx.stroke()};rows.forEach(y=>{star(28,y-66,14);heart(w-28,y-62,14);butterfly(28,y+66,13);star(w-28,y+62,13);for(let n=0;n<4;n++){ctx.fillStyle='#d8b675';ctx.fillRect(17,y+83+n*10,7,4)}});ctx.restore()}
  function drawCaption(ctx:CanvasRenderingContext2D,theme:ThemeInfo,boxes:PhotoBox[]):void {
  const caption=$<HTMLInputElement>('#caption').value.trim();
  if(!caption||!boxes.length)return;
  const box=boxes.reduce((lowest,current)=>current.y+current.h>lowest.y+lowest.h?current:lowest);
  ctx.save();ctx.fillStyle=$<HTMLInputElement>('#captionTextColor').value||theme.ink;ctx.textAlign='center';ctx.textBaseline='middle';ctx.font=selectedLayout==='portrait'?'500 15px "IBM Plex Sans",sans-serif':'500 19px "IBM Plex Sans",sans-serif';
  ctx.fillText(caption,box.x+box.w/2,box.y+box.h-28,box.w-24);ctx.restore();
}
function drawDesign(ctx:CanvasRenderingContext2D,boxes:PhotoBox[],theme:ThemeInfo):void{if(designStyle==='none')return;const glyph=designStyle==='sparkles'?'✦':designStyle==='hearts'?'♡':'✿';ctx.save();ctx.fillStyle=theme.accent;ctx.globalAlpha=.75;ctx.font='22px "Apple Color Emoji","Segoe UI Emoji",sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';boxes.forEach(box=>{ctx.fillText(glyph,box.x+18,box.y+18);ctx.fillText(glyph,box.x+box.w-18,box.y+box.h-18)});ctx.restore()}
  function drawStickers(ctx:CanvasRenderingContext2D,w:number,h:number):void{if(!stickers.length)return;ctx.save();ctx.textAlign='center';ctx.textBaseline='middle';ctx.shadowColor='#30271f35';ctx.shadowBlur=8;stickers.forEach(sticker=>{ctx.font=sticker.size+'px "Apple Color Emoji","Segoe UI Emoji",sans-serif';ctx.fillText(sticker.emoji,sticker.x*w,sticker.y*h)});ctx.restore()}
  let stripBlobCache:Promise<Blob|null>|null=null;
  function renderStrip():Promise<void>{
    if(!photos.length)return renderPromise;
    renderError=null;stripBlobCache=null;
    const version=++renderVersion,canvas=$('#stripCanvas'),ctx=requireCanvasContext(canvas),theme=themeInfo[selectedTheme],geometry=layoutGeometry(),boxes=geometry.boxes,sources=[...photos];
    canvas.width=geometry.w;canvas.height=geometry.h;canvas.classList.add('is-rendering');
    renderPromise=withTimeout(Promise.all(sources.map(src=>loadPhoto(src))),7800,'Strip photo decoding').then(images=>{
      if(version!==renderVersion)return;
      ctx.clearRect(0,0,geometry.w,geometry.h);drawPaper(ctx,geometry.w,geometry.h,theme);drawFrameHeader(ctx,geometry.w,theme,boxes);
      if(selectedLayout==='portrait')drawPortraitFrame(ctx);
      images.forEach((image,index)=>{
        const box=boxes[index];if(!box)return;
        const inset=selectedTheme==='midnight'?8:0,x=box.x+inset,y=box.y+inset,w=box.w-inset*2,h=box.h-inset*2;
        drawPhotoFrame(ctx,box.x,box.y,box.w,box.h,theme);ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
        const baseFilter=selectedLayout==='strip'&&selectedTheme==='classic'?'grayscale(1) contrast(1.12) brightness(.94)':selectedTheme==='midnight'?'contrast(1.08) saturate(1.1) brightness(.92)':'none',selectedFilterCss=filterCss[selectedFilter]||'none';
        ctx.filter=selectedFilterCss==='none'?baseFilter:(baseFilter==='none'?selectedFilterCss:baseFilter+' '+selectedFilterCss);
        const scale=Math.max(w/image.width,h/image.height),sourceWidth=w/scale,sourceHeight=h/scale;
        ctx.drawImage(image,(image.width-sourceWidth)/2,(image.height-sourceHeight)/2,sourceWidth,sourceHeight,x,y,w,h);
        if(selectedLayout==='strip'&&selectedTheme==='classic'){
          const vignette=ctx.createRadialGradient(x+w*.5,y+h*.48,Math.min(w,h)*.18,x+w*.5,y+h*.5,Math.max(w,h)*.72);
          vignette.addColorStop(0,'rgba(0,0,0,0)');vignette.addColorStop(1,'rgba(0,0,0,.34)');ctx.fillStyle=vignette;ctx.fillRect(x,y,w,h);
          for(let grain=0;grain<1100;grain++){const gx=x+(grain*127+index*37)%w,gy=y+(grain*211+index*53)%h;ctx.globalAlpha=grain%3===0?.11:.045;ctx.fillStyle=grain%2?'#fff':'#171612';ctx.fillRect(gx,gy,grain%7===0?2:1,1)}ctx.globalAlpha=1;
        }
        ctx.restore();
      });
      if(selectedTheme==='midnight')drawMidnightDoodles(ctx,geometry.w,boxes);
      drawCaption(ctx,theme,boxes);drawDesign(ctx,boxes,theme);drawStickers(ctx,geometry.w,geometry.h);
    }).catch(error=>{renderError=error;console.error('[booth error] strip composition failed',error);toast('One of the photos could not be added. Please try again.')}).finally(()=>{if(version===renderVersion)canvas.classList.remove('is-rendering')});
    $('#previewTheme').textContent=theme.name;$('#datePreview').textContent=[($('#showDate').checked?capturedAt.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}):''),($('#showTime').checked?capturedAt.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}):'')].filter(Boolean).join(' · ');
    return renderPromise;
  }
  ['caption','showDate','showTime'].forEach(id=>$('#'+id).addEventListener('input',renderStrip));$('#showDate').addEventListener('change',renderStrip);$('#showTime').addEventListener('change',renderStrip);$('#captionTextColor').addEventListener('input',()=>{customCaptionColor=true;renderStrip()});$('#dateTimeTextColor').addEventListener('input',()=>{customDateTimeColor=true;renderStrip()});
    const printTheater=$('#printTheater'),previewModal=$('#previewModal');
    const printPaper=$('.print-paper',printTheater),printTitle=$('.print-title h2',printTheater),printSubtitle=$('.print-title p',printTheater),printStatus=$<HTMLElement>('#printStatus',printTheater);
    printPaper.addEventListener('animationend',event=>{
      if(event.animationName!=='paperRelease')return;
      printTitle.textContent='Your little keepsake is ready.';
      printSubtitle.textContent='Fresh from the booth, just for you.';
      printTheater.classList.add('print-complete');
      printStatus.textContent='Your photo strip is ready';
      setCurrentStep('done');
    });
  const stepperObserver=new MutationObserver(()=>{
    if(previewModal.classList.contains('open')){
      const previewCard=$('.preview-card',previewModal);
      previewCard.insertBefore(stepper,previewCard.firstChild);
      return;
    }
    if(printTheater.classList.contains('open')){
      const theaterInner=$('.print-theater-inner',printTheater);
      theaterInner.insertBefore(stepper,theaterInner.firstChild);
      if(printTheater.classList.contains('print-complete'))setCurrentStep('done');
      return;
    }
    placeStepperInBooth();
  });
  stepperObserver.observe(printTheater,{attributes:true,attributeFilter:['class']});
  stepperObserver.observe(previewModal,{attributes:true,attributeFilter:['class']});
  $('#printSave').addEventListener('click',()=>{if(printTheater.classList.contains('print-complete'))$('#saveStrip').click()});
  $('#printShare').addEventListener('click',()=>{if(printTheater.classList.contains('print-complete'))$('#shareStrip').click()});
  $('#retryPrint').addEventListener('click',()=>{setStatus('Preparing your keepsake…');void showPrintTheater()});
  $('#retakeLastPhoto').addEventListener('click',()=>{if(!photos.length)return;const lastIndex=Math.min(photoCount,photos.length)-1;setCurrentStep('shoot');void session(lastIndex)});
  $('#printCustomize').addEventListener('click',()=>{
    if(!printTheater.classList.contains('print-complete'))return;
    printTheater.classList.remove('open','feeding','printed','released','print-complete');
    printTheater.setAttribute('aria-hidden','true');
    document.body.classList.remove('is-printing');
    $('.strip-stage').appendChild($('#stripCanvas'));
    previewModal.classList.add('open');
  });
  $('#closePreview').addEventListener('click',()=>previewModal.classList.remove('open'));
  previewModal.addEventListener('click',e=>{if(e.target===previewModal)previewModal.classList.remove('open')});
  $('#retake').addEventListener('click',()=>{previewModal.classList.remove('open');stickers=[];setCurrentStep('shoot');const sessionTask=session();renderStepper();void sessionTask.finally(renderStepper)});
  function startNewStrip():void{
    printTheater.classList.remove('open','processing','feeding','printed','released','print-complete');
    printTheater.setAttribute('aria-hidden','true');
    previewModal.classList.remove('open');
    document.body.classList.remove('is-printing');
    $('.strip-stage').appendChild($('#stripCanvas'));
    clearCapturedPhotos();stripBlobCache=null;stickers=[];
    setCurrentStep('setup');
    updateProgress(0);
    $('#progressText').textContent='Your strip';
    setStatus('');
    window.scrollTo({top:0,behavior:'smooth'});
    shutter.focus({preventScroll:true});
  }
  $('#newStrip').addEventListener('click',startNewStrip);
  $('#printTakeAnother').addEventListener('click',()=>{
    if(!printTheater.classList.contains('print-complete'))return;
    if(window.confirm('Start another session? This will discard your current photo strip.'))startNewStrip();
  });
  function confetti(){const box=$('#confetti');box.innerHTML='';const colors=['#f1b8b1','#e8cf9e','#b6cbb8','#d7b9d0','#f2dcaa'];for(let i=0;i<70;i++){const el=document.createElement('i');el.style.left=Math.random()*100+'%';el.style.background=colors[i%colors.length];el.style.animationDelay=Math.random()*.75+'s';el.style.animationDuration=(1.6+Math.random()*1.4)+'s';el.style.transform=`rotate(${Math.random()*360}deg)`;box.appendChild(el)}setTimeout(()=>box.innerHTML='',3400)}
  async function canvasBlob():Promise<Blob|null>{
    try{await renderPromise;if(renderError)throw renderError;if(!stripBlobCache)stripBlobCache=canvasToBlob($('#stripCanvas'));return await withTimeout(stripBlobCache,8000,'PNG export')}
    catch(error){console.error('Photo strip export failed:',error);stripBlobCache=null;toast('The strip could not be exported. Please try again.');return null}
  }
  $('#saveStrip').addEventListener('click',async()=>{const name=`snappy-baby-${Date.now()}.png`;let pickerTask:Promise<SavePickerResult>|null=null;if(window.showSaveFilePicker){try{pickerTask=window.showSaveFilePicker({suggestedName:name,types:[{description:'PNG photo strip',accept:{'image/png':['.png']}}]}).then((handle):SavePickerResult=>({handle}),(error:unknown):SavePickerResult=>({error}))}catch(e){}}const blob=await canvasBlob();if(!blob)return;if(pickerTask){const result=await pickerTask;if('handle' in result){try{const writable=await result.handle.createWritable();await writable.write(blob);await writable.close();confetti();toast('Photo strip saved to your computer ✨');setCurrentStep('done');return}catch(e){toast('Could not write the file. Downloading it instead.')}}else if(errorName(result.error)==='AbortError')return}downloadStrip(blob,name);confetti();toast('Photo strip downloaded ✨');setCurrentStep('done')});
  $('#shareStrip').addEventListener('click',async()=>{const blob=await canvasBlob();if(!blob)return;const file=new File([blob],`snappy-baby-${Date.now()}.png`,{type:'image/png'});try{if(navigator.canShare?.({files:[file]}))await navigator.share({files:[file],title:'My Snappy Baby strip',text:'A little moment, made mine.'});else if(navigator.share)await navigator.share({title:'My Snappy Baby strip',text:'Made with Snappy Baby ✨'});else{const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=file.name;a.click();toast('Image downloaded — it is ready to share')}setCurrentStep('done')}catch(error){if(errorName(error)!=='AbortError')toast('Sharing is unavailable in this browser')}});
  $('#themeMode').addEventListener('click',()=>{const dark=document.documentElement.dataset.mode!=='dark';document.documentElement.dataset.mode=dark?'dark':'light';$('#modeIcon').innerHTML=dark?'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>':'<path d="M20.2 15.4A8.5 8.5 0 0 1 8.6 3.8 8.5 8.5 0 1 0 20.2 15.4Z"/>'});
  const faqModal=$<HTMLDivElement>('#faqModal'),faqButton=$<HTMLButtonElement>('#faqButton'),welcomeFaqLink=$<HTMLAnchorElement>('#welcomeFaqLink');
  let faqReturnFocus:HTMLElement=faqButton;
  let faqPreviousOverflow:{body:string;document:string}|null=null;
  const faqQuestions=$$<HTMLButtonElement>('.faq-question',faqModal);
  faqQuestions.forEach(question=>question.addEventListener('click',()=>{
    const shouldOpen=question.getAttribute('aria-expanded')!=='true';
    faqQuestions.forEach(itemButton=>{
      const expanded=itemButton===question&&shouldOpen;
      itemButton.setAttribute('aria-expanded',String(expanded));
      const answerId=itemButton.getAttribute('aria-controls');
      const answer=answerId?faqModal.querySelector<HTMLElement>('#'+answerId):null;
      const item=itemButton.closest<HTMLElement>('.faq-item');
      if(!answerId||!answer||!item)throw new Error('FAQ question is missing its answer panel.');
      answer.setAttribute('aria-hidden',String(!expanded));
      item.classList.toggle('is-open',expanded);
    });
  }));
  function openFaq(trigger:HTMLElement):void{
    if(!faqModal.classList.contains('open')){
      faqPreviousOverflow={body:document.body.style.overflow,document:document.documentElement.style.overflow};
      document.body.style.overflow='hidden';
      document.documentElement.style.overflow='hidden';
    }
    faqReturnFocus=trigger;
    faqModal.classList.remove('is-closing');
    faqModal.classList.add('open');
    faqModal.setAttribute('aria-hidden','false');
    $('#closeFaq').focus();
  }
  function finishFaqClose():void{
    if(!faqModal.classList.contains('is-closing'))return;
    faqModal.classList.remove('open','is-closing');
    faqModal.setAttribute('aria-hidden','true');
    if(faqPreviousOverflow){
      document.body.style.overflow=faqPreviousOverflow.body;
      document.documentElement.style.overflow=faqPreviousOverflow.document;
      faqPreviousOverflow=null;
    }
    faqReturnFocus.focus();
  }
  function closeFaq():void{
    if(!faqModal.classList.contains('open')||faqModal.classList.contains('is-closing'))return;
    // Keep the modal mounted until its CSS exit animation finishes.
    faqModal.classList.add('is-closing');
  }
  const shortcutsPopover=$<HTMLDivElement>('#shortcutsPopover'),closeShortcuts=$<HTMLButtonElement>('#closeShortcuts');
  function closeShortcutsPopover(restoreFocus=true):void{if(shortcutsPopover.hidden)return;shortcutsPopover.hidden=true;faqButton.setAttribute('aria-expanded','false');if(restoreFocus)faqButton.focus()}
  function openShortcutsPopover():void{shortcutsPopover.hidden=false;faqButton.setAttribute('aria-expanded','true');closeShortcuts.focus()}
  faqButton.addEventListener('click',()=>shortcutsPopover.hidden?openShortcutsPopover():closeShortcutsPopover());
  closeShortcuts.addEventListener('click',()=>closeShortcutsPopover());
  $('#shortcutsFaqLink').addEventListener('click',()=>{closeShortcutsPopover(false);openFaq(faqButton)});
  document.addEventListener('pointerdown',event=>{if(!shortcutsPopover.hidden&&event.target instanceof Node&&!shortcutsPopover.contains(event.target)&&event.target!==faqButton)closeShortcutsPopover(false)});
    welcomeFaqLink.addEventListener('click',event=>{event.preventDefault();openFaq(welcomeFaqLink)});
    const howItWorksLink=$<HTMLAnchorElement>('.welcome-nav a[href="#howItWorks"]'),howItWorksSection=$<HTMLElement>('#howItWorks'),howItWorksHeading=$<HTMLHeadingElement>('#howTitle');
    howItWorksLink.addEventListener('click',event=>{event.preventDefault();history.replaceState(null,'','#howItWorks');howItWorksSection.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});howItWorksHeading.focus({preventScroll:true})});
  $('#closeFaq').addEventListener('click',closeFaq);
  faqModal.addEventListener('click',event=>{if(event.target===faqModal)closeFaq()});
  faqModal.addEventListener('animationend',event=>{if(event.target===faqModal)finishFaqClose()});
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'){
      if(!shortcutsPopover.hidden)closeShortcutsPopover();
      else if(faqModal.classList.contains('open'))closeFaq();
      else $('#previewModal').classList.remove('open');
      return;
    }
    if(event.key==='Tab'&&!shortcutsPopover.hidden){const items=Array.from(shortcutsPopover.querySelectorAll<HTMLElement>('button:not([disabled])'));const first=items[0],last=items[items.length-1];if(first&&last&&(event.shiftKey&&document.activeElement===first||!event.shiftKey&&document.activeElement===last)){event.preventDefault();(event.shiftKey?last:first).focus()}return}
    if(event.key!=='Tab'||!faqModal.classList.contains('open')||faqModal.classList.contains('is-closing'))return;
    // Keep keyboard focus within the dialog while it is open.
    const focusable=Array.from(faqModal.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
    const first=focusable[0],last=focusable[focusable.length-1],active=document.activeElement;
    if(!first||!last)return;
    if(event.shiftKey&&(active===first||!faqModal.contains(active))){event.preventDefault();last.focus()}
    else if(!event.shiftKey&&(active===last||!faqModal.contains(active))){event.preventDefault();first.focus()}
  });
  function connectInfoDialog(dialog:HTMLDialogElement,links:readonly HTMLAnchorElement[],closeButton:HTMLButtonElement):void{
    let previousOverflow:{body:string;document:string}|null=null;
    links.forEach(link=>link.addEventListener('click',event=>{
        event.preventDefault();
        previousOverflow={body:document.body.style.overflow,document:document.documentElement.style.overflow};
        document.body.style.overflow='hidden';
        document.documentElement.style.overflow='hidden';
        dialog.showModal();
      }));
    closeButton.addEventListener('click',()=>dialog.close());
    dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close()});
    dialog.addEventListener('keydown',event=>{
      if(event.key==='Escape'){
        event.preventDefault();
        dialog.close();
      }
    });
    dialog.addEventListener('close',()=>{
      if(!previousOverflow)return;
      document.body.style.overflow=previousOverflow.body;
      document.documentElement.style.overflow=previousOverflow.document;
      previousOverflow=null;
    });
  }
  connectInfoDialog($<HTMLDialogElement>('#privacyPolicyDialog'),[$<HTMLAnchorElement>('#welcomePrivacyLink'),$<HTMLAnchorElement>('#welcomeFooterPrivacyLink'),$<HTMLAnchorElement>('#studioPrivacyLink')],$<HTMLButtonElement>('#closePrivacyPolicy'));
  connectInfoDialog($<HTMLDialogElement>('#aboutDialog'),[$<HTMLAnchorElement>('#welcomeAboutLink')],$<HTMLButtonElement>('#closeAbout'));
    // Photos are ordered top-to-bottom here; swap a path to change one hero slot.
    const heroStripPhotos=[
      {src:strip1Sample,alt:'Black-and-white portrait with glasses and a hand resting at the chin.'},
      {src:strip4Sample,alt:'Black-and-white portrait with a raised hand beside the face.'},
      {src:strip3Sample,alt:'Black-and-white portrait with a raised peace sign.'},
      {src:strip2Sample,alt:'Black-and-white portrait wearing a cap and looking to the side.'},
    ] as const;
    const sampleStripPhotos=$<HTMLDivElement>('#sampleStripPhotos');
    const sampleStripImages=heroStripPhotos.map(photo=>{const image=new Image();image.className='sample-strip-photo';image.alt=photo.alt;image.width=800;image.height=450;image.decoding='async';image.fetchPriority='high';image.src=photo.src;image.addEventListener('error',()=>console.error('Homepage sample strip photo failed to load:',photo.src),{once:true});return image});
    sampleStripPhotos.replaceChildren(...sampleStripImages);
    const samplePrinterWrap=$<HTMLDivElement>('.sample-printer-wrap');
    function updateHeroStripMask():void{samplePrinterWrap.classList.toggle('is-bleeding',samplePrinterWrap.scrollHeight>samplePrinterWrap.clientHeight+1)}
    window.addEventListener('resize',updateHeroStripMask,{passive:true});
    // Reuse the same local sample photos in the static How it works illustrations.
    function makeHowImage(index:number,className:string):HTMLImageElement{const image=new Image();image.className=className;image.alt='';image.width=800;image.height=450;image.loading='lazy';image.decoding='async';image.src=heroStripPhotos[index].src;return image}
    $<HTMLImageElement>('[data-how-camera-photo]').replaceWith(makeHowImage(1,'how-camera-photo'));
    $<HTMLDivElement>('[data-how-mini-strip]').replaceChildren(...[0,3,2,1].map(index=>makeHowImage(index,'how-mini-photo')));
    const sampleStripImagesDecoded=Promise.all(sampleStripImages.map(image=>image.decode())).then(()=>true).catch(error=>{console.error('Homepage sample strip images could not be decoded:',error);return false});
    const loadingScreen=$('#loadingScreen'),loadingContent=$('#loadingContent'),loadingStatus=$('#loadingStatus'),loadingError=$('#loadingError'),loadingErrorText=$('#loadingErrorText'),loadingMessages=['Setting up your booth...','Warming up the camera...','Almost ready...'],BOOTH_LOADING_MIN_MS=450,BOOTH_LOADING_MAX_MS=8000;let loadingMessageTimer:ReturnType<typeof setInterval>|null=null;
    function cycleLoadingMessage(){let index=0;loadingStatus.textContent=loadingMessages[index];if(loadingMessageTimer)clearInterval(loadingMessageTimer);loadingMessageTimer=setInterval(()=>{index=(index+1)%loadingMessages.length;loadingStatus.classList.add('is-changing');setTimeout(()=>{loadingStatus.textContent=loadingMessages[index];loadingStatus.classList.remove('is-changing')},180)},1000)}
    function clearLoadingMessage(){if(loadingMessageTimer)clearInterval(loadingMessageTimer);loadingMessageTimer=null}
    function showLoading(){loadingError.classList.add('hidden');loadingContent.classList.remove('hidden');setScreenVisibility('loading',true);loadingScreen.classList.remove('is-leaving');cycleLoadingMessage();requestAnimationFrame(()=>loadingScreen.classList.add('is-visible'));loadingScreen.focus({preventScroll:true})}
    function cameraErrorMessage(error:unknown):string{if(errorProperty(error,'message')==='camera-timeout')return 'Camera setup is taking too long. Check that your camera is connected and allowed for this site, then try again.';if(errorName(error)==='NotFoundError'||errorName(error)==='DevicesNotFoundError')return 'No camera was found. Connect a camera, then allow Camera access in your browser site settings.';if(errorName(error)==='NotAllowedError'||errorName(error)==='PermissionDeniedError')return 'Camera access was blocked. Open the site controls near your browser address bar, set Camera to Allow, then try again.';if(errorName(error)==='NotReadableError'||errorName(error)==='TrackStartError')return 'Your camera may be in use by another app. Close that app, then allow Camera access for this site and try again.';return 'In your browser, open the site controls near the address bar, allow Camera access, then try again.'}
    async function showCameraError(error:unknown):Promise<void>{clearLoadingMessage();loadingContent.classList.add('hidden');loadingErrorText.textContent=cameraErrorMessage(error);loadingError.classList.remove('hidden');$('#retryCamera').focus({preventScroll:true})}
    async function enterBooth(){const app=$('#boothApp');clearLoadingMessage();setScreenVisibility('home',false);setScreenVisibility('booth',true);placeStepperInBooth();app.classList.add('booth-arriving');loadingScreen.classList.add('is-leaving');await wait(400);setScreenVisibility('loading',false);loadingScreen.classList.remove('is-visible','is-leaving');startPoseCoach();startLightingCheck();$('#shutter').focus({preventScroll:true});setTimeout(()=>app.classList.remove('booth-arriving'),700)}
    // Home -> loading -> booth. Keep the booth hidden until the camera is playing.
    // Booth visuals are CSS/SVG and sounds use Web Audio, so no asset files need preloading.
    // The minimum prevents a flash; the maximum bounds permission and camera startup.
    async function beginCameraSetup(){const attempt=++cameraAttempt,startTime=performance.now();showLoading();$('#welcomeScreen').classList.add('is-leaving');setTimeout(()=>$('#welcomeScreen').classList.add('hidden'),300);const cameraReady=prepareCamera(attempt);let timeoutId;const timeout=new Promise((resolve,reject)=>{timeoutId=setTimeout(()=>reject(new Error('camera-timeout')),BOOTH_LOADING_MAX_MS)});try{await Promise.race([cameraReady,timeout]);clearTimeout(timeoutId);await wait(Math.max(0,BOOTH_LOADING_MIN_MS-(performance.now()-startTime)));if(attempt!==cameraAttempt)return;await enterBooth()}catch(error){clearTimeout(timeoutId);if(attempt!==cameraAttempt)return;cameraAttempt++;stopCamera();$('#cameraStatus').textContent='STUDIO VIEW';fallback.classList.remove('hidden');video.classList.add('hidden');await wait(Math.max(0,BOOTH_LOADING_MIN_MS-(performance.now()-startTime)));if(attempt+1===cameraAttempt)await showCameraError(error)}}
    $('#beginBooth').addEventListener('click',()=>{const button=$('#beginBooth');if(button.disabled)return;button.disabled=true;$('#welcomeScreen').setAttribute('aria-hidden','true');beginCameraSetup()});
    $('#retryCamera').addEventListener('click',()=>{beginCameraSetup()});
    $('#backHome').addEventListener('click',async()=>{cameraAttempt++;stopLightingCheck();stopCamera();clearLoadingMessage();loadingScreen.classList.add('is-leaving');await wait(400);loadingScreen.classList.add('hidden');loadingScreen.classList.remove('is-visible','is-leaving');loadingScreen.setAttribute('aria-hidden','true');const welcome=$('#welcomeScreen'),button=$('#beginBooth');welcome.classList.remove('hidden','is-leaving');welcome.setAttribute('aria-hidden','false');button.disabled=false;button.focus({preventScroll:true})});
    // Edit this list to change the headline words; keep copy accurate for the browser-based app.
    const ROTATING_WORDS=['browser','own time'];
    const heroRotatingSlot=$<HTMLElement>('#heroRotatingSlot');
    const heroRotatingWords=ROTATING_WORDS.map((word,index)=>{
      if(index===0)return heroRotatingSlot.querySelector<HTMLElement>('.hero-rotating-word')!;
      const element=document.createElement('span');element.className='hero-rotating-word';element.textContent=word;heroRotatingSlot.append(element);return element;
    });
    const rotationMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
    let activeRotatingWord=0,rotationReady=false,rotationInView=false,rotationTimer:ReturnType<typeof setTimeout>|null=null,transitionTimer:ReturnType<typeof setTimeout>|null=null,rotationTransitioning=false;
    const canRotate=()=>rotationReady&&rotationInView&&!document.hidden&&!rotationMotion.matches;
    function clearRotationTimer():void{if(rotationTimer!==null){clearTimeout(rotationTimer);rotationTimer=null}}
    function scheduleRotation(delay:number):void{if(!canRotate()||rotationTimer!==null||rotationTransitioning)return;rotationTimer=setTimeout(()=>{rotationTimer=null;rollHeadlineWord()},delay)}
    function finishHeadlineRoll():void{if(transitionTimer!==null){clearTimeout(transitionTimer);transitionTimer=null}heroRotatingWords.forEach((word,index)=>{word.classList.remove('is-outgoing','is-entering');word.classList.toggle('is-current',index===activeRotatingWord)});rotationTransitioning=false;scheduleRotation(2000)}
    function rollHeadlineWord():void{if(!canRotate()||rotationTransitioning)return;rotationTransitioning=true;const previous=activeRotatingWord,next=(previous+1)%heroRotatingWords.length;activeRotatingWord=next;const incoming=heroRotatingWords[next];incoming.classList.add('is-entering');void incoming.offsetWidth;heroRotatingWords[previous].classList.add('is-outgoing');incoming.classList.remove('is-entering');incoming.classList.add('is-current');transitionTimer=setTimeout(finishHeadlineRoll,600)}
    function syncHeadlineRotation():void{if(!canRotate()){clearRotationTimer();return}scheduleRotation(3500)}
    function resetHeadlineForReducedMotion():void{clearRotationTimer();if(transitionTimer!==null){clearTimeout(transitionTimer);transitionTimer=null}activeRotatingWord=0;rotationTransitioning=false;heroRotatingWords.forEach((word,index)=>{word.classList.remove('is-outgoing','is-entering');word.classList.toggle('is-current',index===0)})}
    rotationMotion.addEventListener('change',()=>{if(rotationMotion.matches)resetHeadlineForReducedMotion();else syncHeadlineRotation()});
    document.addEventListener('visibilitychange',syncHeadlineRotation);
    const headlineObserver=new IntersectionObserver(entries=>{rotationInView=entries[0]?.isIntersecting??false;syncHeadlineRotation()},{threshold:.05});
    headlineObserver.observe($('#welcomeTitle'));
    window.addEventListener('pagehide',()=>{clearRotationTimer();if(transitionTimer!==null)clearTimeout(transitionTimer);headlineObserver.disconnect()},{once:true});
    void Promise.all([document.fonts.ready,sampleStripImagesDecoded]).then(([,imagesDecoded])=>{updateHeroStripMask();if(imagesDecoded)document.documentElement.classList.add('home-motion-ready');rotationReady=true;syncHeadlineRotation()});
    requestAnimationFrame(()=>document.documentElement.classList.add('ready'));
})();
