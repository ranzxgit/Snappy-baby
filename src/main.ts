import './styles/styles.css';
import { playCameraStream, requestCameraStream, stopCameraStream } from './camera';
import { filterCss } from './filters';
import { canvasToBlob, downloadStrip } from './strip';
import { setScreenVisibility } from './screens/flow';
import type { CameraFacing, DesignStyle, Filter, LayoutGeometry, LayoutName, PhotoBox, PhotoStrip, PortraitFrame, Sticker, ThemeInfo, ThemeName } from './types';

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
  function $(selector:'#camera',root?:ParentNode):HTMLVideoElement;
  function $(selector:'#stripCanvas',root?:ParentNode):HTMLCanvasElement;
  function $(selector:'#printPhoto',root?:ParentNode):HTMLImageElement;
  function $(selector:'#shutter'|'#switchCamera'|'#timerControl'|'#flashToggle'|'#beginBooth'|'#settingsFocus'|'#suggestPose'|'#themeMode'|'#faqButton'|'#closeFaq'|'#welcomeLens'|'#retryCamera'|'#backHome'|'#closePreview'|'#saveStrip'|'#shareStrip'|'#retake'|'#newStrip'|'#printSave'|'#printShare'|'#printCustomize'|'#printTakeAnother',root?:ParentNode):HTMLButtonElement;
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
  let stream:MediaStream|null=null,facing:CameraFacing='user',busy=false,photos:string[]=[],stickers:Sticker[]=[],selectedTheme:ThemeName='classic',selectedFilter:Filter='bw',selectedLayout:LayoutName='strip',countdownSeconds=3,photoCount=4,shotInterval=2,flashEnabled=true,designStyle:DesignStyle='none',capturedAt=new Date(),audioContext:AudioContext|null=null,draggedSticker=-1,customCaptionColor=false,customDateTimeColor=false,currentStep:BoothStep='setup';
  const stepper=$<HTMLElement>('#boothStepper');
  const stepItems=Array.from(stepper.querySelectorAll<HTMLLIElement>('.stepper-step')).map(item=>{
    const step=item.dataset.step;
    const button=item.querySelector<HTMLButtonElement>('.stepper-button');
    const description=item.querySelector<HTMLElement>('.stepper-visually-hidden');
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
    stepper.style.setProperty('--stepper-delay',movingForward?'400ms':'0ms');
    renderStepper();
    if(stepPulseTimer)clearTimeout(stepPulseTimer);
    const activeStep=stepper.querySelector<HTMLLIElement>(`[data-step="${step}"]`);
    if(!activeStep)return;
    activeStep.classList.add('is-pulsing');
    stepPulseTimer=setTimeout(()=>activeStep.classList.remove('is-pulsing'),800);
  }
  function placeStepperInBooth():void{$('#boothApp').insertBefore(stepper,$('#cameraScreen'))}
  renderStepper();
  stepItems.find(({step})=>step==='setup')?.button.addEventListener('click',()=>{
    if(busy||photos.length||currentStep==='setup')return;
    setCurrentStep('setup');
    $('#timerControl').focus({preventScroll:true});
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
  $$<HTMLButtonElement>('.layout-choice',layoutPanel).forEach(b=>{b.type='button';b.setAttribute('aria-pressed',String(b.classList.contains('active')));b.addEventListener('click',()=>{if(isLayoutName(b.dataset.layout))selectedLayout=b.dataset.layout;$$<HTMLButtonElement>('.layout-choice',layoutPanel).forEach(x=>{const active=x===b;x.classList.toggle('active',active);x.setAttribute('aria-pressed',String(active))});renderStrip()})});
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
  const themeSummary=parentOf($('#previewTheme')),previewActions=$('.preview-actions'),previewNote=$('.tiny-note'),textColorPanel=document.createElement('div');
  textColorPanel.className='text-color-panel';textColorPanel.innerHTML='<label class="text-color-control"><span>Caption color</span><input type="color" id="captionTextColor" value="'+themeInfo[selectedTheme].ink+'" aria-label="Choose caption text color"></label><label class="text-color-control"><span>Date &amp; time color</span><input type="color" id="dateTimeTextColor" value="'+themeInfo[selectedTheme].ink+'" aria-label="Choose date and time text color"></label>';
  previewOptions.replaceChildren(layoutPanel,sectionHeads[0],themeGrid,themeSummary,sectionHeads[1],filterTray,sectionHeads[2],captionControls,textColorPanel,dateLine,decoratePanel,previewActions,previewNote);
  homeSettings.classList.remove('hidden');$('#cameraScreen').classList.add('camera-only');document.body.classList.add('camera-fit');$('.app-shell').classList.add('camera-fit');homeSettings.classList.add('studio-settings');
  const panelMarkup='<p class="studio-kicker">YOUR SESSION</p><h2 class="studio-panel-title">Ready when you are</h2><fieldset class="capture-setting countdown-setting"><legend>Countdown</legend><div class="countdown-options"><label><input type="radio" name="studioCountdown" value="0"><span>Off</span></label><label><input type="radio" name="studioCountdown" value="3" checked><span>3 sec</span></label><label><input type="radio" name="studioCountdown" value="5"><span>5 sec</span></label><label><input type="radio" name="studioCountdown" value="10"><span>10 sec</span></label></div></fieldset><div class="studio-selects"><label class="capture-setting">Number of photos<select id="photoCountSelect"><option value="2">2 photos</option><option value="4" selected>4 photos</option></select></label><label class="capture-setting">Time between shots<select id="shotIntervalSelect"><option value="1">1 second</option><option value="2" selected>2 seconds</option><option value="3">3 seconds</option></select></label></div><div class="studio-start-slot"></div><div class="studio-progress"><div class="shot-dots" id="shotDots" role="list" aria-label="Photo progress"></div></div>';
  homeSettings.innerHTML=panelMarkup;const studioStartSlot=$('.studio-start-slot',homeSettings),studioProgress=$('.studio-progress',homeSettings),progressRow=$('.progress-row'),captureRow=$('.capture-row'),studioStatus=$('.camera-under .status');captureRow.replaceChildren(shutter);studioStartSlot.append(shutter);const captureFinish=document.createElement('div');captureFinish.className='studio-capture-finish';captureFinish.append(studioStartSlot,progressRow,studioProgress,studioStatus);homeSettings.append(captureFinish);$('.camera-under').remove();
  const quickFrameRow=document.createElement('div');quickFrameRow.className='toolbar-group frame-toolbar';quickFrameRow.innerHTML='<span class="toolbar-label">FRAME</span><button type="button" class="start-template-choice active" data-theme="classic" aria-pressed="true">Classic</button><button type="button" class="start-template-choice" data-theme="minimal" aria-pressed="false">Modern</button><button type="button" class="start-template-choice" data-theme="film" aria-pressed="false">Film</button>';const homeTemplateButtons=$$<HTMLButtonElement>('.start-template-choice',quickFrameRow);const clonedFilterTray=filterTray.cloneNode(true);if(!(clonedFilterTray instanceof HTMLElement))throw new Error('Could not clone filter controls.');const homeFilterTray=clonedFilterTray;homeFilterTray.removeAttribute('id');homeFilterTray.classList.add('start-filter-tray');const favoriteFilters:Filter[]=['original','warm','vintage','golden','bw','soft','rose','lavender'];$$<HTMLButtonElement>('.filter-chip',homeFilterTray).forEach(chip=>{if(!isFilter(chip.dataset.filter)||!favoriteFilters.includes(chip.dataset.filter)){chip.remove();return}chip.type='button';chip.setAttribute('aria-pressed',String(chip.dataset.filter===selectedFilter))});const moodGroup=document.createElement('div');moodGroup.className='toolbar-group mood-toolbar';moodGroup.innerHTML='<span class="toolbar-label">MOOD</span>';moodGroup.append(homeFilterTray);const studioToolbar=document.createElement('section');studioToolbar.className='studio-toolbar';studioToolbar.setAttribute('aria-label','Photo style');studioToolbar.append(quickFrameRow,moodGroup);$('#cameraScreen').insertAdjacentElement('afterend',studioToolbar);
  const updateMoodFade=():void=>{homeFilterTray.dataset.fadeLeft=String(homeFilterTray.scrollLeft>1);homeFilterTray.dataset.fadeRight=String(homeFilterTray.scrollLeft+homeFilterTray.clientWidth<homeFilterTray.scrollWidth-1)};
  homeFilterTray.addEventListener('scroll',updateMoodFade,{passive:true});window.addEventListener('resize',updateMoodFade,{passive:true});updateMoodFade();
  const cameraControlRow=document.createElement('div');cameraControlRow.className='camera-controls';cameraControlRow.innerHTML='<button class="camera-control active" id="flashToggle" type="button" aria-pressed="true"><span class="camera-control-icon">✧</span><span>Flash</span></button><button class="camera-control" id="timerControl" type="button"><span class="camera-control-icon">◷</span><span id="timerLabel">Timer · 3s</span></button>';const existingSwitch=$('#switchCamera');cameraControlRow.append(existingSwitch);const cameraShell=$('.camera-shell');cameraShell.append(cameraControlRow);const switchControl=existingSwitch.closest('.view-actions');if(switchControl&&!switchControl.children.length)switchControl.remove();
  $$<HTMLButtonElement>('.filter-chip').forEach(button=>{button.type='button';button.setAttribute('aria-pressed',String(button.dataset.filter===selectedFilter))});
  
  const countdownChoices=$$<HTMLInputElement>('input[name="studioCountdown"]',homeSettings),timerLabel=$('#timerLabel');
  function setCountdown(seconds:string):void{countdownSeconds=Number(seconds);countdownChoices.forEach(input=>{input.checked=Number(input.value)===countdownSeconds});timerLabel.textContent=countdownSeconds?'Timer · '+countdownSeconds+'s':'Timer · Off';$('#timerControl').setAttribute('aria-label',countdownSeconds?'Timer set to '+countdownSeconds+' seconds. Click to change.':'Timer off. Click to change.')}
  countdownChoices.forEach(input=>input.addEventListener('change',()=>{if(input.checked)setCountdown(input.value)}));
  const photoCountSelect=$<HTMLSelectElement>('#photoCountSelect'),shotIntervalSelect=$<HTMLSelectElement>('#shotIntervalSelect'),flashToggle=$<HTMLButtonElement>('#flashToggle');
  photoCountSelect.addEventListener('change',()=>{photoCount=Number(photoCountSelect.value);updateProgress(0)});
  shotIntervalSelect.addEventListener('change',()=>{shotInterval=Number(shotIntervalSelect.value)});
  flashToggle.addEventListener('click',()=>{flashEnabled=!flashEnabled;flashToggle.setAttribute('aria-pressed',String(flashEnabled));flashToggle.classList.toggle('active',flashEnabled)});
  $('#timerControl').addEventListener('click',()=>{const values=[3,5,10,0],index=values.indexOf(countdownSeconds);setCountdown(String(values[(index+1+values.length)%values.length]))});
  $('#settingsFocus').addEventListener('click',()=>$<HTMLInputElement>('input[name="studioCountdown"]:checked',homeSettings).focus());
  setCountdown(String(countdownSeconds));updateProgress(0);
  const finePointer=window.matchMedia('(hover:hover) and (pointer:fine)');cameraShell.addEventListener('pointermove',event=>{if(!finePointer.matches)return;const rect=cameraShell.getBoundingClientRect(),x=(event.clientX-rect.left)/rect.width-.5,y=(event.clientY-rect.top)/rect.height-.5;cameraShell.style.setProperty('--tilt-x',(x*2.2)+'deg');cameraShell.style.setProperty('--tilt-y',(-y*2.2)+'deg')});cameraShell.addEventListener('pointerleave',()=>{cameraShell.style.setProperty('--tilt-x','0deg');cameraShell.style.setProperty('--tilt-y','0deg')});
  function selectFilter(name:Filter):void{
    selectedFilter=name;
    $$<HTMLButtonElement>('.filter-chip').forEach(button=>{
      const active=button.dataset.filter===name;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    });
    const activeChip=$$<HTMLButtonElement>('.filter-chip',homeFilterTray).find(button=>button.dataset.filter===name);
    if(activeChip){
      const trayRect=homeFilterTray.getBoundingClientRect(),chipRect=activeChip.getBoundingClientRect();
      const scrollDelta=chipRect.left<trayRect.left?chipRect.left-trayRect.left:chipRect.right>trayRect.right?chipRect.right-trayRect.right:0;
      if(scrollDelta)homeFilterTray.scrollBy({left:scrollDelta,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
    }
    video.style.setProperty('--live-filter',filterCss[name]);
    if(photos.length)renderStrip();
  }

  $$<HTMLButtonElement>('.filter-chip',homeFilterTray).forEach(b=>b.addEventListener('click',()=>{if(isFilter(b.dataset.filter))selectFilter(b.dataset.filter)}));
  homeTemplateButtons.forEach(b=>b.addEventListener('click',()=>{const name=b.dataset.theme;if(!isThemeName(name))return;selectTheme(name);toast(themeInfo[name].name+' selected for your next collage')}));
  function selectTheme(name:ThemeName):void{selectedTheme=name;themeButtons.forEach(b=>{const active=b.dataset.theme===name;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active))});homeTemplateButtons.forEach(b=>{const active=b.dataset.theme===name;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active))});$('#previewTheme').textContent=themeInfo[name].name;if(!customCaptionColor)$<HTMLInputElement>('#captionTextColor').value=themeInfo[name].ink;if(!customDateTimeColor)$<HTMLInputElement>('#dateTimeTextColor').value=themeInfo[name].ink;if(photos.length)renderStrip()}
  function setStatus(text:string):void{$('#status').textContent=text}
  function toast(text:string):void{const t=$('#toast');t.textContent=text;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2600)}
  let cameraAttempt=0;
  function stopCamera():void{stopCameraStream(stream);stream=null;video.srcObject=null}
  async function prepareCamera(attempt:number):Promise<boolean>{const cameraStream=await requestCameraStream(facing);if(attempt!==cameraAttempt){stopCameraStream(cameraStream);throw new Error('Camera setup was cancelled.')}stream=cameraStream;await playCameraStream(video,cameraStream,facing);if(attempt!==cameraAttempt)throw new Error('Camera setup was cancelled.');fallback.classList.add('hidden');$('#cameraStatus').textContent='LIVE';return true}
  async function startCamera():Promise<boolean>{const attempt=++cameraAttempt;try{return await prepareCamera(attempt)}catch{if(attempt===cameraAttempt){stopCamera();$('#cameraStatus').textContent='STUDIO VIEW';fallback.classList.remove('hidden');video.classList.add('hidden')}return false}}
  $('#switchCamera').addEventListener('click',async()=>{facing=facing==='user'?'environment':'user';stopCamera();await startCamera();toast(facing==='user'?'Front camera':'Rear camera')});
const poses=['Move slightly left','Perfect lighting - stay here','Smile naturally','Relax your shoulders','Bring your faces a little closer','Chin toward the light','Look just above the lens'];let poseIndex=0,poseCoachTimer:ReturnType<typeof setInterval>|null=null;function showPoseSuggestion(text:string){$('#poseTipText').textContent=text;const tip=$('#poseTip');tip.classList.remove('coach-update');void tip.offsetWidth;tip.classList.add('coach-update')}function startPoseCoach():void{if(poseCoachTimer)clearInterval(poseCoachTimer);poseCoachTimer=setInterval(()=>{poseIndex=(poseIndex+1)%poses.length;showPoseSuggestion(poses[poseIndex])},6200)}
  $('#suggestPose').addEventListener('click',()=>{poseIndex=(poseIndex+1+Math.floor(Math.random()*(poses.length-1)))%poses.length;showPoseSuggestion(poses[poseIndex])});
  function sound(freq=880,duration=.09){try{audioContext=audioContext||new(window.AudioContext||window.webkitAudioContext)();const o=audioContext.createOscillator(),g=audioContext.createGain();o.connect(g);g.connect(audioContext.destination);o.frequency.value=freq;o.type='sine';g.gain.setValueAtTime(.09,audioContext.currentTime);g.gain.exponentialRampToValueAtTime(.001,audioContext.currentTime+duration);o.start();o.stop(audioContext.currentTime+duration)}catch(e){}}
  function playShutterSound(){try{audioContext=audioContext||new(window.AudioContext||window.webkitAudioContext)();if(audioContext.state==='suspended')audioContext.resume();const now=audioContext.currentTime,oscillator=audioContext.createOscillator(),toneGain=audioContext.createGain(),noiseBuffer=audioContext.createBuffer(1,Math.ceil(audioContext.sampleRate*.065),audioContext.sampleRate),noiseData=noiseBuffer.getChannelData(0);for(let i=0;i<noiseData.length;i++)noiseData[i]=(Math.random()*2-1)*(1-i/noiseData.length);const noise=audioContext.createBufferSource(),filter=audioContext.createBiquadFilter(),noiseGain=audioContext.createGain();noise.buffer=noiseBuffer;filter.type='lowpass';filter.frequency.setValueAtTime(2600,now);noise.connect(filter);filter.connect(noiseGain);noiseGain.connect(audioContext.destination);noiseGain.gain.setValueAtTime(.0001,now);noiseGain.gain.exponentialRampToValueAtTime(.14,now+.004);noiseGain.gain.exponentialRampToValueAtTime(.0001,now+.065);oscillator.type='triangle';oscillator.frequency.setValueAtTime(1350,now);oscillator.frequency.exponentialRampToValueAtTime(360,now+.055);oscillator.connect(toneGain);toneGain.connect(audioContext.destination);toneGain.gain.setValueAtTime(.0001,now);toneGain.gain.exponentialRampToValueAtTime(.075,now+.003);toneGain.gain.exponentialRampToValueAtTime(.0001,now+.06);noise.start(now);noise.stop(now+.07);oscillator.start(now);oscillator.stop(now+.065)}catch(error){}}
  function wait(ms:number):Promise<void>{
    const skipPrintDelay=document.body.classList.contains('is-printing')&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return new Promise(resolve=>setTimeout(resolve,skipPrintDelay?0:ms));
  }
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
  function updateProgress(n:number):void{
    const thumbs=$('#shotDots'),currentIndex=n<photoCount&&photos.length===n?n:-1;
    $('#progressText').textContent=n<photoCount?'Photo '+(n+1):'Photo '+photoCount;
    $('#progressFill').style.width=(n/photoCount*100)+'%';
    if(!thumbs)return;
    thumbs.style.setProperty('--shot-count',String(photoCount));
    thumbs.replaceChildren(...Array.from({length:photoCount},(_,index)=>{
      const captured=Boolean(photos[index]),current=index===currentIndex&&!captured,thumb=document.createElement('div');
      thumb.className='shot-thumbnail'+(captured?' captured':'')+(current?' is-current':'');
      thumb.setAttribute('role','listitem');
      thumb.setAttribute('aria-label',captured?'Photo '+(index+1)+' captured':current?'Photo '+(index+1)+', current':'Photo '+(index+1)+' waiting');
      if(photos[index]){
        const image=document.createElement('img');
        image.src=photos[index];
        image.alt='Captured photo '+(index+1);
        thumb.append(image);
      }else{
        const number=document.createElement('span');
        number.textContent=String(index+1).padStart(2,'0');
        thumb.append(number);
      }
      return thumb;
    }));
  }
  function requireCanvasContext(canvas:HTMLCanvasElement):CanvasRenderingContext2D{const context=canvas.getContext('2d');if(!context)throw new Error('A 2D canvas context is not available.');return context}
  function capture():string{const canvas=document.createElement('canvas'),width=video.videoWidth||800,height=video.videoHeight||1000;canvas.width=width;canvas.height=height;const context=requireCanvasContext(canvas);if(video.videoWidth){if(facing==='user'){context.translate(width,0);context.scale(-1,1)}context.drawImage(video,0,0,width,height)}else{const background=context.createLinearGradient(0,0,width,height);background.addColorStop(0,'#ead8ce');background.addColorStop(.56,'#f5e6dc');background.addColorStop(1,'#cad8cf');context.fillStyle=background;context.fillRect(0,0,width,height);context.fillStyle='#f3eee5';context.beginPath();context.ellipse(width*.5,height*.85,width*.34,height*.35,0,0,Math.PI*2);context.fill();context.fillStyle='#d5a087';context.beginPath();context.ellipse(width*.5,height*.39,width*.18,height*.2,0,0,Math.PI*2);context.fill();context.fillStyle='#44352f';context.beginPath();context.ellipse(width*.5,height*.3,width*.2,height*.14,Math.PI,0,Math.PI);context.fill();context.fillStyle='#f4f0e7';context.fillRect(width*.42,height*.57,width*.16,height*.16)}return canvas.toDataURL('image/jpeg',.9)}
  function getPrintImage():string{return $<HTMLCanvasElement>('#stripCanvas').toDataURL('image/png')}
  async function session():Promise<void>{if(busy)return;busy=true;const captureOptions=[...homeSettings.querySelectorAll<HTMLInputElement|HTMLSelectElement>('input,select'),$<HTMLButtonElement>('#timerControl'),$<HTMLButtonElement>('#flashToggle')];const setCaptureControls=(disabled:boolean):void=>captureOptions.forEach(control=>control.disabled=disabled);setCaptureControls(true);photos=[];stickers=[];shutter.disabled=true;$<HTMLButtonElement>('#switchCamera').disabled=true;updateProgress(0);try{for(let i=countdownSeconds;i>=1;i--){setStatus('Photo in '+i+'…');tick(i);await wait(1000)}$('#countdown').classList.remove('show');for(let i=0;i<photoCount;i++){setStatus('Taking photo '+(i+1)+' of '+photoCount+'…');fireFlash();await wait(45);photos.push(capture());updateProgress(i+1);if(i<photoCount-1){for(let seconds=shotInterval;seconds>0;seconds--){setStatus('Photo '+(i+1)+' saved · next in '+seconds+'…');await wait(1000)}}}capturedAt=new Date();$('#progressText').textContent='All '+photoCount+', just for you';setStatus('Preparing your keepsake…');$('#previewTheme').textContent=themeInfo[selectedTheme].name;$('.preview-card',$('#previewModal')).scrollTop=0;await renderStrip();const theater=$('#printTheater'),paper=$('.print-paper'),title=$('.print-title h2'),subtitle=$('.print-title p');theater.classList.remove('processing','feeding','printed','released','print-complete');paper.classList.remove('released');paper.style.setProperty('clip-path','inset(0 0 100% 0 round 2px)','important');paper.style.transform='';paper.style.filter='';paper.style.removeProperty('--paper-shadow-y');paper.style.removeProperty('--paper-shadow-blur');paper.style.removeProperty('--paper-shadow-alpha');title.classList.remove('print-ready-title');subtitle.classList.remove('print-ready-subtitle');title.textContent='Making your keepsake';subtitle.textContent='Your photos are on their way.';$<HTMLImageElement>('#printPhoto').src=getPrintImage();theater.classList.add('open','processing');theater.setAttribute('aria-hidden','false');document.body.classList.add('is-printing');await wait(820);theater.classList.remove('processing');theater.classList.add('feeding');await runPrintFeed();theater.classList.remove('feeding');theater.classList.add('printed','released');paper.classList.add('released');await wait(620);title.textContent='Your little keepsake is ready.';subtitle.textContent='Fresh from the booth, just for you.';title.classList.add('print-ready-title');subtitle.classList.add('print-ready-subtitle');await wait(420);theater.classList.add('print-complete')}catch(error){console.error('Photobooth session failed:',error);$('#countdown').classList.remove('show');setStatus('That shot did not finish. Please try again.');toast('The photo session was interrupted. Please try again.')}finally{setCaptureControls(false);busy=false;shutter.disabled=false;$<HTMLButtonElement>('#switchCamera').disabled=false}}shutter.addEventListener('click',session);
  themeButtons.forEach(b=>b.addEventListener('click',()=>{const theme=b.dataset.theme;if(isThemeName(theme))selectTheme(theme)}));
  $$<HTMLButtonElement>('#filters .filter-chip').forEach(b=>b.addEventListener('click',()=>{if(isFilter(b.dataset.filter))selectFilter(b.dataset.filter)}));
  let renderVersion=0,renderPromise=Promise.resolve();
  const photoImageCache=new Map<string,Promise<HTMLImageElement>>();
  function loadPhoto(src:string):Promise<HTMLImageElement>{const cached=photoImageCache.get(src);if(cached)return cached;const imagePromise=new Promise<HTMLImageElement>((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('Could not load captured photo.'));im.src=src});photoImageCache.set(src,imagePromise);return imagePromise}
  function portraitFrame():PortraitFrame{const photoWidth=340,photoHeight=222,gap=12,padding=24,footer=62,bottom=14,stackHeight=photoCount*photoHeight+Math.max(0,photoCount-1)*gap,width=photoWidth+padding*2,height=padding+stackHeight+footer+bottom;return{x:(1080-width)/2,y:(1350-height)/2,width,height,photoWidth,photoHeight,gap,padding,stackHeight}}
function layoutGeometry():LayoutGeometry{const boxes=[];let w,h;if(selectedLayout==='portrait'){const frame=portraitFrame();w=1080;h=1350;for(let i=0;i<photoCount;i++)boxes.push({x:frame.x+frame.padding,y:frame.y+frame.padding+i*(frame.photoHeight+frame.gap),w:frame.photoWidth,h:frame.photoHeight});return{w,h,boxes}}if(photoCount===2){if(selectedLayout==='strip'){w=640;boxes.push({x:20,y:20,w:600,h:800},{x:20,y:840,w:600,h:800});h=1660}else if(selectedLayout==='film'){w=960;boxes.push({x:180,y:112,w:276,h:360},{x:504,y:112,w:276,h:360});h=620}else if(selectedLayout==='mosaic'){w=1040;boxes.push({x:72,y:112,w:552,h:576},{x:640,y:210,w:328,h:380});h=840}else{w=960;const pw=396,ph=592;boxes.push({x:64,y:112,w:pw,h:ph},{x:64+pw+24,y:112,w:pw,h:ph});h=816}return{w,h,boxes}}if(selectedLayout==='grid'){w=960;const x=64,pw=396,ph=592,gap=24,top=112;for(let i=0;i<4;i++)boxes.push({x:x+(i%2)*(pw+gap),y:top+Math.floor(i/2)*(ph+gap),w:pw,h:ph});h=top+ph*2+gap+112}else if(selectedLayout==='strip'){const top=20,pw=600,ph=800,gap=20;w=640;for(let i=0;i<4;i++)boxes.push({x:20,y:top+i*(ph+gap),w:pw,h:ph});h=top+4*ph+3*gap+20}else if(selectedLayout==='film'){w=1344;const pw=276;for(let i=0;i<4;i++)boxes.push({x:72+i*300,y:112,w:pw,h:360});h=620}else if(selectedLayout==='mosaic'){w=1040;boxes.push({x:72,y:112,w:552,h:576});for(let i=0;i<3;i++)boxes.push({x:640,y:120+i*192,w:328,h:176});h=840}else{w=1040;const pw=444,ph=288;for(let i=0;i<4;i++)boxes.push({x:72+(i%2)*452,y:112+Math.floor(i/2)*(ph+24),w:pw,h:ph});h=840}return{w,h,boxes}}function drawPaper(ctx:CanvasRenderingContext2D,w:number,h:number,theme:ThemeInfo):void{if(selectedLayout==='strip'&&selectedTheme==='classic'){const gradient=ctx.createLinearGradient(0,0,w,h);gradient.addColorStop(0,'#080807');gradient.addColorStop(.5,'#171613');gradient.addColorStop(1,'#050504');ctx.fillStyle=gradient;ctx.fillRect(0,0,w,h);ctx.save();for(let i=0;i<2600;i++){const x=(i*127+31)%w,y=(i*211+17)%h;ctx.globalAlpha=(i%4===0?.11:.045);ctx.fillStyle=i%2?'#e8e1ce':'#79756b';ctx.fillRect(x,y,i%9===0?2:1,1)}ctx.restore();return}if(selectedLayout==='portrait'){const gradient=ctx.createLinearGradient(0,0,w,h);gradient.addColorStop(0,'#a9c1da');gradient.addColorStop(.48,'#91afd0');gradient.addColorStop(1,'#7899bf');ctx.fillStyle=gradient;ctx.fillRect(0,0,w,h);ctx.save();for(let i=0;i<1500;i++){const x=(i*127+31)%w,y=(i*211+17)%h;ctx.globalAlpha=(i%3===0?.055:.028);ctx.fillStyle=i%2?'#f5f4eb':'#405d80';ctx.fillRect(x,y,i%7===0?2:1,1)}ctx.globalAlpha=.11;ctx.strokeStyle='#eaf1f7';ctx.lineWidth=2;[.18,.52,.84].forEach(ratio=>{ctx.beginPath();ctx.moveTo(0,h*ratio);ctx.lineTo(w,h*ratio+3);ctx.stroke()});ctx.globalAlpha=.16;ctx.strokeStyle='#526f92';ctx.lineWidth=24;ctx.strokeRect(12,12,w-24,h-24);ctx.restore();return}const midnight=selectedTheme==='midnight',gradient=ctx.createLinearGradient(0,0,w,h);gradient.addColorStop(0,midnight?'#100f10':'#f1efe8');gradient.addColorStop(1,midnight?'#251819':'#e8e6df');ctx.fillStyle=gradient;ctx.fillRect(0,0,w,h);ctx.save();ctx.globalAlpha=midnight ? .08 : .025;ctx.fillStyle=midnight?'#eadfc8':'#526a86';for(let i=0;i<56;i++){const x=(i*97+23)%w,y=(i*193+41)%h;ctx.fillRect(x,y,1.5,1.5)}ctx.globalAlpha=midnight ? .65 : .28;ctx.strokeStyle=midnight?'#b89a62':'#7286a0';ctx.lineWidth=1;ctx.strokeRect(14.5,14.5,w-29,h-29);ctx.restore()}
  function drawPortraitFrame(ctx:CanvasRenderingContext2D):void{const frame=portraitFrame();ctx.save();ctx.shadowColor='rgba(36,31,24,.28)';ctx.shadowBlur=32;ctx.shadowOffsetY=22;ctx.fillStyle='#24221f';ctx.fillRect(frame.x,frame.y,frame.width,frame.height);ctx.shadowColor='transparent';ctx.shadowBlur=0;ctx.shadowOffsetY=0;ctx.fillStyle='#eee4cf';ctx.fillRect(frame.x+7,frame.y+7,frame.width-14,frame.height-14);ctx.strokeStyle='#9a8567';ctx.lineWidth=1;ctx.strokeRect(frame.x+10.5,frame.y+10.5,frame.width-21,frame.height-21);ctx.restore()}function drawFrameHeader(ctx:CanvasRenderingContext2D,w:number,theme:ThemeInfo,boxes:PhotoBox[]):void{if(selectedLayout==='portrait'||(selectedLayout==='strip'&&selectedTheme==='classic'))return;const midnight=selectedTheme==='midnight',ink=midnight?'#eadfc8':'#58769b';ctx.save();ctx.textBaseline='alphabetic';ctx.textAlign='left';ctx.fillStyle=ink;ctx.font='700 34px "DM Sans",sans-serif';ctx.fillText('SNAPPY BABY',64,53);ctx.fillStyle=midnight?'#d8b675':'#6d7f96';ctx.font='600 12px "DM Sans",sans-serif';ctx.fillText(midnight?'PHOTOBOOTH':'SELF PHOTO STUDIO',66,76);ctx.textAlign='right';ctx.font='600 10px "DM Sans",sans-serif';ctx.fillStyle=midnight?'#d8b675':'#71839a';ctx.fillText(midnight?'MIDNIGHT MEMORIES':'FOUR CUTS  ·  NO. 04',w-64,64);let centers=[];if(selectedLayout==='strip')centers=boxes.map(b=>({y:b.y+b.h/2,top:b.y}));else if(selectedLayout==='film'||selectedLayout==='mosaic')centers=[{y:boxes[0].y+boxes[0].h/2,top:boxes[0].y}];else if(photoCount===2)centers=boxes.map(b=>({y:b.y+b.h/2,top:b.y}));else centers=[0,2].map(i=>({y:boxes[i].y+boxes[i].h/2,top:boxes[i].y}));for(const row of centers){for(const side of ['left','right']){const sideX=midnight?(side==='left'?38:w-38):(side==='left'?24:w-24);ctx.save();ctx.translate(sideX,row.y);ctx.rotate(side==='left'?-Math.PI/2:Math.PI/2);ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=midnight?'#c8ad7b':'#617a99';ctx.font='500 12px "DM Sans",sans-serif';ctx.fillText(midnight?'MIDNIGHT MEMORIES · SNAPPY BABY':'SNAPPY BABY · CELEBRATE EVERYDAY',0,0);ctx.restore();ctx.fillStyle=ink;ctx.font='700 12px "DM Sans",sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(midnight?'✦':'◆',sideX,row.top+12)}}ctx.restore()}
  function drawPhotoFrame(ctx:CanvasRenderingContext2D,x:number,y:number,w:number,h:number,theme:ThemeInfo):void{ctx.save();if(selectedLayout==='strip'&&selectedTheme==='classic'){ctx.strokeStyle='#34322d';ctx.lineWidth=2;ctx.strokeRect(x+1,y+1,w-2,h-2)}else if(selectedLayout==='portrait'){ctx.fillStyle='#d6c7a9';ctx.fillRect(x-4,y-4,w+8,h+8);ctx.strokeStyle='#88795f';ctx.lineWidth=1;ctx.strokeRect(x-3.5,y-3.5,w+7,h+7)}else{ctx.fillStyle=selectedTheme==='midnight'?'#070707':'#fbfaf6';ctx.fillRect(x-2,y-2,w+4,h+4)}ctx.restore()}
  function drawMidnightDoodles(ctx:CanvasRenderingContext2D,w:number,boxes:PhotoBox[]):void{const rows:number[]=[];for(const b of boxes){const y=Math.round((b.y+b.h/2)/16)*16;if(!rows.includes(y))rows.push(y)}ctx.save();ctx.strokeStyle='#eee8dc';ctx.lineWidth=2.2;ctx.lineCap='round';ctx.lineJoin='round';ctx.globalAlpha=.92;const star=(x:number,y:number,r:number):void=>{ctx.beginPath();for(let i=0;i<10;i++){const a=-Math.PI/2+i*Math.PI/5,rr=i%2?r*.42:r;ctx[i?'lineTo':'moveTo'](x+Math.cos(a)*rr,y+Math.sin(a)*rr)}ctx.closePath();ctx.stroke()};const heart=(x:number,y:number,r:number):void=>{ctx.beginPath();ctx.moveTo(x,y+r*.42);ctx.bezierCurveTo(x-r*1.2,y-r*.2,x-r*.65,y-r,x,y-r*.35);ctx.bezierCurveTo(x+r*.65,y-r,x+r*1.2,y-r*.2,x,y+r*.42);ctx.stroke()};const butterfly=(x:number,y:number,r:number):void=>{ctx.beginPath();ctx.ellipse(x-r*.45,y-r*.2,r*.43,r*.62,-.6,0,Math.PI*2);ctx.ellipse(x+r*.45,y-r*.2,r*.43,r*.62,.6,0,Math.PI*2);ctx.moveTo(x,y-r*.5);ctx.lineTo(x,y+r*.55);ctx.moveTo(x,y-r*.35);ctx.quadraticCurveTo(x-r*.45,y-r*.8,x-r*.6,y-r*.58);ctx.moveTo(x,y-r*.35);ctx.quadraticCurveTo(x+r*.45,y-r*.8,x+r*.6,y-r*.58);ctx.stroke()};rows.forEach(y=>{star(28,y-66,14);heart(w-28,y-62,14);butterfly(28,y+66,13);star(w-28,y+62,13);for(let n=0;n<4;n++){ctx.fillStyle='#d8b675';ctx.fillRect(17,y+83+n*10,7,4)}});ctx.restore()}
  function drawCaption(ctx:CanvasRenderingContext2D,w:number,h:number,theme:ThemeInfo):void{const caption=$('#caption').value.trim(),captionColor=$('#captionTextColor').value||theme.ink,dateTimeColor=$('#dateTimeTextColor').value||theme.ink;ctx.save();if(selectedLayout==='portrait'){const frame=portraitFrame(),footerY=frame.y+frame.height;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=captionColor;ctx.font='600 15px Georgia,serif';ctx.fillText(caption||'A little moment',w/2,footerY-43,frame.width-36);const date=[($('#showDate').checked?capturedAt.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}):''),($('#showTime').checked?capturedAt.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}):'')].filter(Boolean).join(' · ');if(date){ctx.fillStyle=dateTimeColor;ctx.font='500 10px "DM Sans",sans-serif';ctx.fillText(date,w/2,footerY-25)}ctx.fillStyle='#73634f';ctx.font='600 8px "DM Sans",sans-serif';ctx.fillText('SNAPPY BABY  ·  FOUR CUTS',w/2,footerY-10);ctx.restore();return}ctx.fillStyle=theme.ink;ctx.textAlign='center';ctx.textBaseline='middle';if(theme.decoration){ctx.font='20px "Apple Color Emoji","Segoe UI Emoji",sans-serif';ctx.fillStyle=theme.accent;ctx.fillText(theme.decoration,w/2,h-108)}ctx.fillStyle=captionColor;ctx.font='600 19px "DM Sans",sans-serif';ctx.fillText(caption,w/2,h-82,w-64);ctx.strokeStyle=theme.accent+'55';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(w*.36,h-60);ctx.lineTo(w*.64,h-60);ctx.stroke();const date=[($('#showDate').checked?capturedAt.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}):''),($('#showTime').checked?capturedAt.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}):'')].filter(Boolean).join('  ·  ');if(date){ctx.fillStyle=dateTimeColor;ctx.font='500 13px "DM Sans",sans-serif';ctx.fillText(date,w/2,h-40)}ctx.fillStyle=selectedTheme==='midnight'?'#d8b675':'#58769b';ctx.font='600 9px "DM Sans",sans-serif';ctx.fillText('SNAPPY BABY · SELF PHOTO STUDIO',w/2,h-20);ctx.restore()}
  function drawDesign(ctx:CanvasRenderingContext2D,boxes:PhotoBox[],theme:ThemeInfo):void{if(designStyle==='none')return;const glyph=designStyle==='sparkles'?'✦':designStyle==='hearts'?'♡':'✿';ctx.save();ctx.fillStyle=theme.accent;ctx.globalAlpha=.75;ctx.font='22px "Apple Color Emoji","Segoe UI Emoji",sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';boxes.forEach(box=>{ctx.fillText(glyph,box.x+18,box.y+18);ctx.fillText(glyph,box.x+box.w-18,box.y+box.h-18)});ctx.restore()}
  function drawStickers(ctx:CanvasRenderingContext2D,w:number,h:number):void{if(!stickers.length)return;ctx.save();ctx.textAlign='center';ctx.textBaseline='middle';ctx.shadowColor='#30271f35';ctx.shadowBlur=8;stickers.forEach(sticker=>{ctx.font=sticker.size+'px "Apple Color Emoji","Segoe UI Emoji",sans-serif';ctx.fillText(sticker.emoji,sticker.x*w,sticker.y*h)});ctx.restore()}
  function renderStrip():Promise<void>{if(!photos.length)return renderPromise;const version=++renderVersion,canvas=$('#stripCanvas'),ctx=requireCanvasContext(canvas),theme=themeInfo[selectedTheme],geometry=layoutGeometry(),boxes=geometry.boxes,sources=[...photos];canvas.width=geometry.w;canvas.height=geometry.h;canvas.classList.add('is-rendering');renderPromise=Promise.all(sources.map(loadPhoto)).then(images=>{if(version!==renderVersion)return;ctx.clearRect(0,0,geometry.w,geometry.h);drawPaper(ctx,geometry.w,geometry.h,theme);drawFrameHeader(ctx,geometry.w,theme,boxes);if(selectedLayout==='portrait')drawPortraitFrame(ctx);images.forEach((image,index)=>{const box=boxes[index];if(!box)return;const inset=selectedTheme==='midnight'?8:0,x=box.x+inset,y=box.y+inset,w=box.w-inset*2,h=box.h-inset*2;drawPhotoFrame(ctx,box.x,box.y,box.w,box.h,theme);ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();const baseFilter=selectedLayout==='strip'&&selectedTheme==='classic'?'grayscale(1) contrast(1.12) brightness(.94)':selectedTheme==='midnight'?'contrast(1.08) saturate(1.1) brightness(.92)':'none',selectedFilterCss=filterCss[selectedFilter]||'none';ctx.filter=selectedFilterCss==='none'?baseFilter:(baseFilter==='none'?selectedFilterCss:baseFilter+' '+selectedFilterCss);const scale=Math.max(w/image.width,h/image.height),sourceWidth=w/scale,sourceHeight=h/scale;ctx.drawImage(image,(image.width-sourceWidth)/2,(image.height-sourceHeight)/2,sourceWidth,sourceHeight,x,y,w,h);if(selectedLayout==='strip'&&selectedTheme==='classic'){const vignette=ctx.createRadialGradient(x+w*.5,y+h*.48,Math.min(w,h)*.18,x+w*.5,y+h*.5,Math.max(w,h)*.72);vignette.addColorStop(0,'rgba(0,0,0,0)');vignette.addColorStop(1,'rgba(0,0,0,.34)');ctx.fillStyle=vignette;ctx.fillRect(x,y,w,h);for(let grain=0;grain<1100;grain++){const gx=x+(grain*127+index*37)%w,gy=y+(grain*211+index*53)%h;ctx.globalAlpha=grain%3===0?.11:.045;ctx.fillStyle=grain%2?'#fff':'#171612';ctx.fillRect(gx,gy,grain%7===0?2:1,1)}ctx.globalAlpha=1}ctx.restore()});if(selectedTheme==='midnight')drawMidnightDoodles(ctx,geometry.w,boxes);drawCaption(ctx,geometry.w,geometry.h,theme);drawDesign(ctx,boxes,theme);drawStickers(ctx,geometry.w,geometry.h)}).catch(()=>toast('One of the photos could not be added. Please retake the strip.')).finally(()=>{if(version===renderVersion)canvas.classList.remove('is-rendering')});$('#previewTheme').textContent=theme.name;$('#datePreview').textContent=[($('#showDate').checked?capturedAt.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}):''),($('#showTime').checked?capturedAt.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}):'')].filter(Boolean).join(' · ');return renderPromise}
  ['caption','showDate','showTime'].forEach(id=>$('#'+id).addEventListener('input',renderStrip));$('#showDate').addEventListener('change',renderStrip);$('#showTime').addEventListener('change',renderStrip);$('#captionTextColor').addEventListener('input',()=>{customCaptionColor=true;renderStrip()});$('#dateTimeTextColor').addEventListener('input',()=>{customDateTimeColor=true;renderStrip()});
    const printTheater=$('#printTheater'),previewModal=$('#previewModal');
    const printPaper=$('.print-paper',printTheater),printPhoto=$<HTMLImageElement>('#printPhoto'),printTitle=$('.print-title h2',printTheater),printSubtitle=$('.print-title p',printTheater),printStatus=$<HTMLElement>('#printStatus',printTheater);
    printPhoto.addEventListener('load',()=>{
      printPhoto.alt=photos.map((_,index)=>`Photo ${index+1} of ${photos.length}`).join(', ');
      $('#printCaption',printTheater).textContent='SNAPPY BABY · '+capturedAt.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
    });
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
  shutter.removeEventListener('click',session);
  shutter.addEventListener('click',()=>{
    if(busy)return;
    setCurrentStep('shoot');
    const sessionTask=session();
    renderStepper();
    void sessionTask.finally(renderStepper);
  });
  $('#printSave').addEventListener('click',()=>{if(printTheater.classList.contains('print-complete'))$('#saveStrip').click()});
  $('#printShare').addEventListener('click',()=>{if(printTheater.classList.contains('print-complete'))$('#shareStrip').click()});
  $('#printCustomize').addEventListener('click',()=>{
    if(!printTheater.classList.contains('print-complete'))return;
    printTheater.classList.remove('open','feeding','printed','released','print-complete');
    printTheater.setAttribute('aria-hidden','true');
    document.body.classList.remove('is-printing');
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
    photos=[];stickers=[];
    setCurrentStep('setup');
    updateProgress(0);
    $('#progressText').textContent='Ready when you are';
    $('#progressFill').style.width='0';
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
  async function canvasBlob():Promise<Blob|null>{await renderPromise;return canvasToBlob($('#stripCanvas'))}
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
  faqButton.addEventListener('click',()=>openFaq(faqButton));
  welcomeFaqLink.addEventListener('click',event=>{event.preventDefault();openFaq(welcomeFaqLink)});
  $('#closeFaq').addEventListener('click',closeFaq);
  faqModal.addEventListener('click',event=>{if(event.target===faqModal)closeFaq()});
  faqModal.addEventListener('animationend',event=>{if(event.target===faqModal)finishFaqClose()});
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'){
      if(faqModal.classList.contains('open'))closeFaq();
      else $('#previewModal').classList.remove('open');
      return;
    }
    if(event.key!=='Tab'||!faqModal.classList.contains('open')||faqModal.classList.contains('is-closing'))return;
    // Keep keyboard focus within the dialog while it is open.
    const focusable=Array.from(faqModal.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
    const first=focusable[0],last=focusable[focusable.length-1],active=document.activeElement;
    if(!first||!last)return;
    if(event.shiftKey&&(active===first||!faqModal.contains(active))){event.preventDefault();last.focus()}
    else if(!event.shiftKey&&(active===last||!faqModal.contains(active))){event.preventDefault();first.focus()}
  });
  function connectInfoDialog(dialog:HTMLDialogElement,link:HTMLAnchorElement,closeButton:HTMLButtonElement):void{
    let previousOverflow:{body:string;document:string}|null=null;
    link.addEventListener('click',event=>{
      event.preventDefault();
      previousOverflow={body:document.body.style.overflow,document:document.documentElement.style.overflow};
      document.body.style.overflow='hidden';
      document.documentElement.style.overflow='hidden';
      dialog.showModal();
    });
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
  connectInfoDialog($<HTMLDialogElement>('#privacyPolicyDialog'),$<HTMLAnchorElement>('#welcomePrivacyLink'),$<HTMLButtonElement>('#closePrivacyPolicy'));
  connectInfoDialog($<HTMLDialogElement>('#aboutDialog'),$<HTMLAnchorElement>('#welcomeAboutLink'),$<HTMLButtonElement>('#closeAbout'));
    const fullFlash=$('#welcomeFullFlash'),lensButton=$('#welcomeLens');lensButton.addEventListener('click',()=>{playShutterSound();fullFlash.classList.remove('is-flashing');void fullFlash.offsetWidth;fullFlash.classList.add('is-flashing')});fullFlash.addEventListener('animationend',()=>fullFlash.classList.remove('is-flashing'));
    const cursorHalo=$('#cursorHalo'),hoverPointer=window.matchMedia('(hover: hover) and (pointer: fine)');let cursorTargetX=0,cursorTargetY=0,cursorCurrentX:number|null=null,cursorCurrentY:number|null=null,cursorFrame=0,cursorFrameTime=0;const moveCursorHalo:FrameRequestCallback=timestamp=>{cursorFrame=0;if(!hoverPointer.matches||!cursorHalo.classList.contains('visible'))return;const elapsed=cursorFrameTime?Math.min(48,timestamp-cursorFrameTime):16;cursorFrameTime=timestamp;if(cursorCurrentX===null||cursorCurrentY===null){cursorCurrentX=cursorTargetX;cursorCurrentY=cursorTargetY}else{const ease=1-Math.exp(-elapsed/95);cursorCurrentX+=(cursorTargetX-cursorCurrentX)*ease;cursorCurrentY+=(cursorTargetY-cursorCurrentY)*ease}cursorHalo.style.setProperty('--cursor-x',cursorCurrentX+'px');cursorHalo.style.setProperty('--cursor-y',cursorCurrentY+'px');if(Math.abs(cursorTargetX-cursorCurrentX)>.15||Math.abs(cursorTargetY-cursorCurrentY)>.15)cursorFrame=requestAnimationFrame(moveCursorHalo);else cursorFrameTime=0};window.addEventListener('pointermove',event=>{if(event.pointerType!=='mouse'||!hoverPointer.matches||$('#welcomeScreen').classList.contains('hidden'))return;cursorTargetX=event.clientX;cursorTargetY=event.clientY;if(cursorCurrentX===null||cursorCurrentY===null){cursorCurrentX=cursorTargetX;cursorCurrentY=cursorTargetY}cursorHalo.classList.add('visible');if(!cursorFrame)cursorFrame=requestAnimationFrame(moveCursorHalo)},{passive:true});const hideCursorHalo=()=>{cursorHalo.classList.remove('visible');cursorCurrentX=null;cursorFrameTime=0};window.addEventListener('pointerleave',hideCursorHalo);window.addEventListener('blur',hideCursorHalo);hoverPointer.addEventListener?.('change',event=>{if(!event.matches)hideCursorHalo()});
    const loadingScreen=$('#loadingScreen'),loadingContent=$('#loadingContent'),loadingStatus=$('#loadingStatus'),loadingError=$('#loadingError'),loadingErrorText=$('#loadingErrorText'),loadingMessages=['Setting up your booth...','Warming up the camera...','Almost ready...'],BOOTH_LOADING_MIN_MS=1200,BOOTH_LOADING_MAX_MS=8000;let loadingMessageTimer:ReturnType<typeof setInterval>|null=null;
    function cycleLoadingMessage(){let index=0;loadingStatus.textContent=loadingMessages[index];if(loadingMessageTimer)clearInterval(loadingMessageTimer);loadingMessageTimer=setInterval(()=>{index=(index+1)%loadingMessages.length;loadingStatus.classList.add('is-changing');setTimeout(()=>{loadingStatus.textContent=loadingMessages[index];loadingStatus.classList.remove('is-changing')},180)},1000)}
    function clearLoadingMessage(){if(loadingMessageTimer)clearInterval(loadingMessageTimer);loadingMessageTimer=null}
    function showLoading(){loadingError.classList.add('hidden');loadingContent.classList.remove('hidden');setScreenVisibility('loading',true);loadingScreen.classList.remove('is-leaving');cycleLoadingMessage();requestAnimationFrame(()=>loadingScreen.classList.add('is-visible'));loadingScreen.focus({preventScroll:true})}
    function cameraErrorMessage(error:unknown):string{if(errorProperty(error,'message')==='camera-timeout')return 'Camera setup is taking too long. Check that your camera is connected and allowed for this site, then try again.';if(errorName(error)==='NotFoundError'||errorName(error)==='DevicesNotFoundError')return 'No camera was found. Connect a camera, then allow Camera access in your browser site settings.';if(errorName(error)==='NotAllowedError'||errorName(error)==='PermissionDeniedError')return 'Camera access was blocked. Open the site controls near your browser address bar, set Camera to Allow, then try again.';if(errorName(error)==='NotReadableError'||errorName(error)==='TrackStartError')return 'Your camera may be in use by another app. Close that app, then allow Camera access for this site and try again.';return 'In your browser, open the site controls near the address bar, allow Camera access, then try again.'}
    async function showCameraError(error:unknown):Promise<void>{clearLoadingMessage();loadingContent.classList.add('hidden');loadingErrorText.textContent=cameraErrorMessage(error);loadingError.classList.remove('hidden');$('#retryCamera').focus({preventScroll:true})}
    async function enterBooth(){const app=$('#boothApp');clearLoadingMessage();setScreenVisibility('home',false);setScreenVisibility('booth',true);app.classList.add('booth-arriving');loadingScreen.classList.add('is-leaving');await wait(400);setScreenVisibility('loading',false);loadingScreen.classList.remove('is-visible','is-leaving');startPoseCoach();$('#shutter').focus({preventScroll:true});setTimeout(()=>app.classList.remove('booth-arriving'),700)}
    // Home -> loading -> booth. Keep the booth hidden until the camera is playing.
    // Booth visuals are CSS/SVG and sounds use Web Audio, so no asset files need preloading.
    // The minimum prevents a flash; the maximum bounds permission and camera startup.
    async function beginCameraSetup(){const attempt=++cameraAttempt,startTime=performance.now();showLoading();$('#welcomeScreen').classList.add('is-leaving');setTimeout(()=>$('#welcomeScreen').classList.add('hidden'),300);const cameraReady=prepareCamera(attempt);let timeoutId;const timeout=new Promise((resolve,reject)=>{timeoutId=setTimeout(()=>reject(new Error('camera-timeout')),BOOTH_LOADING_MAX_MS)});try{await Promise.race([cameraReady,timeout]);clearTimeout(timeoutId);await wait(Math.max(0,BOOTH_LOADING_MIN_MS-(performance.now()-startTime)));if(attempt!==cameraAttempt)return;await enterBooth()}catch(error){clearTimeout(timeoutId);if(attempt!==cameraAttempt)return;cameraAttempt++;stopCamera();$('#cameraStatus').textContent='STUDIO VIEW';fallback.classList.remove('hidden');video.classList.add('hidden');await wait(Math.max(0,BOOTH_LOADING_MIN_MS-(performance.now()-startTime)));if(attempt+1===cameraAttempt)await showCameraError(error)}}
    $('#beginBooth').addEventListener('click',()=>{const button=$('#beginBooth');if(button.disabled)return;button.disabled=true;$('#welcomeScreen').setAttribute('aria-hidden','true');beginCameraSetup()});
    $('#retryCamera').addEventListener('click',()=>{beginCameraSetup()});
    $('#backHome').addEventListener('click',async()=>{cameraAttempt++;stopCamera();clearLoadingMessage();loadingScreen.classList.add('is-leaving');await wait(400);loadingScreen.classList.add('hidden');loadingScreen.classList.remove('is-visible','is-leaving');loadingScreen.setAttribute('aria-hidden','true');const welcome=$('#welcomeScreen'),button=$('#beginBooth');welcome.classList.remove('hidden','is-leaving');welcome.setAttribute('aria-hidden','false');button.disabled=false;button.focus({preventScroll:true})});
    const fontsReady=document.fonts?document.fonts.ready:Promise.resolve();
    const pageVisible=document.visibilityState==='visible'?Promise.resolve():new Promise<void>(resolve=>{const onVisibilityChange=()=>{if(document.visibilityState==='visible'){document.removeEventListener('visibilitychange',onVisibilityChange);resolve()}};document.addEventListener('visibilitychange',onVisibilityChange)});
    // Start only after fonts load and the page is visible, so the reveal isn't spent in a background tab.
    Promise.all([fontsReady,pageVisible]).then(()=>requestAnimationFrame(()=>document.documentElement.classList.add('ready')));
})();