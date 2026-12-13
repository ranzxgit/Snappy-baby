import './styles/styles.css';
import { playCameraStream, requestCameraStream, stopCameraStream } from './camera';
import { getFilterCss, MOODS, restoreMood } from './filters';
import type { Filter } from './filters';
import { canvasToBlob, downloadStripUrl } from './strip';
import { setScreenVisibility } from './screens/flow';
import type { CameraFacing } from './types';
import { CAPTION_DEFAULT, CAPTION_LIMIT, drawCover, drawTemplateThumbnail, EXPORT_WIDTH, loadPrintFonts, localPrintDate, paintStrip, PREVIEW_WIDTH, TEMPLATES } from './print-design';
import type { DecodedPhoto, PrintTemplate } from './print-design';
import strip1Sample from '../assets/strip1.webp';
import strip2Sample from '../assets/strip2.webp';
import strip3Sample from '../assets/strip3.webp';
import strip4Sample from '../assets/strip4.webp';

type SavePickerResult = { handle: SaveFileHandle } | { error: unknown };
type BoothStep = 'setup' | 'shoot' | 'customize' | 'done';
type PrintPreferences = {
  template: PrintTemplate;
  mood: Filter;
  caption: string;
  date: boolean;
};

const PREFERENCES_KEY = 'snappy-baby-print';
const defaultPreferences: PrintPreferences = {
  template: TEMPLATES[0], mood: 'original', caption: CAPTION_DEFAULT, date: false,
};

function readPrintPreferences(): PrintPreferences {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? 'null');
    if (raw && typeof raw === 'object') {
      const saved = raw as Partial<Record<keyof PrintPreferences, unknown>>;
      return {
        template: TEMPLATES.find(template => template.id === saved.template) ?? defaultPreferences.template,
        mood: restoreMood(saved.mood),
        caption: typeof saved.caption === 'string' ? saved.caption.slice(0, CAPTION_LIMIT) : CAPTION_DEFAULT,
        date: saved.date === true,
      };
    }
  } catch { /* Storage may be unavailable in private mode. */ }
  return { ...defaultPreferences };
}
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
  function $(selector:'#shutter'|'#switchCamera'|'#flashToggle'|'#beginBooth'|'#settingsFocus'|'#themeMode'|'#faqButton'|'#closeFaq'|'#welcomeLens'|'#retryCamera'|'#backHome'|'#printSave'|'#printShare'|'#printCustomize'|'#printTakeAnother',root?:ParentNode):HTMLButtonElement;
  function $(selector:'#caption'|'#showDate',root?:ParentNode):HTMLInputElement;
  function $(selector:'#photoCountSelect'|'#shotIntervalSelect',root?:ParentNode):HTMLSelectElement;
  function $<T extends Element=HTMLElement>(selector:string,root?:ParentNode):T;
  function $<T extends Element=HTMLElement>(selector:string,root:ParentNode=document):T{
    const element=root.querySelector<T>(selector);
    if(!element)throw new Error(`Required element not found: ${selector}`);
    return element;
  }
  const $$=<T extends Element=HTMLElement>(selector:string,root:ParentNode=document):T[]=>Array.from(root.querySelectorAll<T>(selector));

  const video=$<HTMLVideoElement>('#camera'),fallback=$('#fallback'), shutter=$<HTMLButtonElement>('#shutter'), countdown=$('#countdown .countdown-number'),countdownOverlay=$('#countdown');
  let stream:MediaStream|null=null,facing:CameraFacing='user',busy=false,photos:string[]=[],countdownSeconds=3,photoCount=4,shotInterval=2,flashEnabled=true,soundEnabled=false,guideEnabled=false,lightHintDismissed=false,capturedAt=new Date(),audioContext:AudioContext|null=null,currentStep:BoothStep='setup';
  let preferences = readPrintPreferences();
  let previousPreferences = { ...preferences };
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
  const homeSettings = $('#cameraScreen .settings');
  const personalizeScreen = $('#personalizeScreen');
  const captionInput = $('#caption');
  const showDateInput = $('#showDate');
  const personalizeStatus = $('#personalizeStatus');
  const photoChoices = $('#previewShotDots');
  let previewRequest = 0;

  function storePrintPreferences(): void {
    try {
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ ...preferences, template: preferences.template.id }));
    } catch { /* Personalize still works with storage disabled. */ }
  }

  function announcePrint(message: string): void {
    personalizeStatus.textContent = message;
  }

  function createChoiceGroup<T extends { id: string; name: string }>(
    group: HTMLElement, options: readonly T[], className: string, onSelect: (option: T) => void,
  ): Map<T['id'], HTMLButtonElement> {
    const choices = new Map<T['id'], HTMLButtonElement>();
    group.setAttribute('role', 'radiogroup');
    options.forEach((option, index) => {
      const button = document.createElement('button');
      button.className = className;
      button.type = 'button';
      button.setAttribute('role', 'radio');
      const label = document.createElement('span');
      label.textContent = option.name;
      button.append(label);
      button.addEventListener('click', () => onSelect(option));
      button.addEventListener('keydown', event => {
        const offset = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : 0;
        if (!offset) return;
        event.preventDefault();
        const next = options[(index + offset + options.length) % options.length];
        onSelect(next);
        choices.get(next.id)?.focus();
      });
      choices.set(option.id, button);
      group.append(button);
    });
    return choices;
  }

  function setChecked(choices: ReadonlyMap<string, HTMLButtonElement>, id: string): void {
    for (const [key, button] of choices) {
      const selected = key === id;
      button.tabIndex = selected ? 0 : -1;
      button.setAttribute('aria-checked', String(selected));
    }
  }
  homeSettings.classList.remove('hidden');$('#cameraScreen').classList.add('camera-only');document.body.classList.add('camera-fit');$('.app-shell').classList.add('camera-fit');homeSettings.classList.add('studio-settings');
  homeSettings.innerHTML=`<h2 class="studio-panel-title">Settings</h2><section class="setup-group timing-group" aria-label="Countdown and timing"><div class="timing-controls" id="timingControls"><fieldset class="capture-setting countdown-setting"><legend>Countdown</legend><div class="countdown-options"><label><input class="visually-hidden" type="radio" name="studioCountdown" value="0"><span>Off</span></label><label><input class="visually-hidden" type="radio" name="studioCountdown" value="3" checked><span>3 sec</span></label><label><input class="visually-hidden" type="radio" name="studioCountdown" value="5"><span>5 sec</span></label><label><input class="visually-hidden" type="radio" name="studioCountdown" value="10"><span>10 sec</span></label></div></fieldset><div class="studio-selects"><label class="capture-setting">Number of photos<select id="photoCountSelect"><option value="2">2 photos</option><option value="4" selected>4 photos</option></select></label><label class="capture-setting">Time between shots<select id="shotIntervalSelect"><option value="1">1 second</option><option value="2" selected>2 seconds</option><option value="3">3 seconds</option></select></label></div></div></section><section class="setup-group frame-setting" aria-labelledby="frameHeading"><h3 class="setup-group-heading" id="frameHeading">Frame</h3><div id="setupFrameChoices" class="setup-frame-choices"></div></section><section class="setup-group mood-setting" aria-labelledby="moodHeading"><h3 class="setup-group-heading" id="moodHeading">Mood</h3><div id="setupMoodChoices" class="setup-mood-choices"></div></section>`;
  // Keep the selects consumed by the existing flow, while exposing accessible radio chips.
  function makeSetupRadioChips(selectId:string,name:string,legendText:string,values:string[],labels:string[]):void{
    const select=$<HTMLSelectElement>('#'+selectId),control=select.parentElement,fieldset=document.createElement('fieldset'),legend=document.createElement('legend'),group=document.createElement('div');
    fieldset.className='capture-setting setup-radio-setting';legend.textContent=legendText;group.className='setup-radio-options';
    select.classList.add('visually-hidden');select.setAttribute('aria-hidden','true');select.tabIndex=-1;
    values.forEach((value,index)=>{const label=document.createElement('label'),input=document.createElement('input'),text=document.createElement('span');input.className='visually-hidden';input.type='radio';input.name=name;input.value=value;input.checked=select.value===value;text.textContent=labels[index];label.append(input,text);group.append(label);input.addEventListener('change',()=>{if(!input.checked)return;select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}))})});
    control?.replaceWith(fieldset);fieldset.append(legend,select,group);
  }
  makeSetupRadioChips('photoCountSelect','setupPhotoCount','Number of photos',['2','4'],['2','4']);
  makeSetupRadioChips('shotIntervalSelect','setupShotInterval','Time between shots',['1','2','3'],['1s','2s','3s']);
  const oldStudioStatus=$('.camera-under .status');
  shutter.innerHTML='<span class="start-button-label">Start</span>';$('.camera-under').remove();
  const cameraStartSlot=$<HTMLElement>('#cameraStartSlot'),startSummary=document.createElement('p');
  startSummary.className='capture-summary';startSummary.id='captureSummary';startSummary.textContent='4 photos \u00b7 3s countdown \u00b7 2s apart \u00b7 or press Space';
  const cancelSessionButton=document.createElement('button');cancelSessionButton.type='button';cancelSessionButton.className='cancel-session-btn';cancelSessionButton.id='cancelSession';cancelSessionButton.hidden=true;cancelSessionButton.textContent='Cancel session';
  const cheeseNote=document.createElement('span');cheeseNote.className='setup-cheese-note';cheeseNote.setAttribute('aria-hidden','true');cheeseNote.innerHTML='<svg viewBox="0 0 40 28" fill="none"><path d="M33 24C26 17 20 12 8 8m0 0 4 8M8 8l9-2"/></svg><span>say cheese!</span>';cameraStartSlot.append(cheeseNote);
  const startSummaryRow=document.createElement('div');startSummaryRow.className='setup-summary-row';startSummaryRow.append(startSummary,cheeseNote);
  cameraStartSlot.append(shutter,startSummaryRow,cancelSessionButton,oldStudioStatus);
  const studioProgress=document.createElement('section');studioProgress.className='studio-progress';studioProgress.setAttribute('aria-label','Photo strip preview');studioProgress.innerHTML='<div class="progress-row"><span class="progress-text" id="progressText" aria-live="polite" aria-atomic="true">Photo 1 of 4</span><span class="shot-progress-dots" id="shotProgressDots" aria-hidden="true"></span></div><div class="shot-dots" id="shotDots" aria-label="Live photo strip preview"></div>';
  const stripTape=document.createElement('span');stripTape.className='setup-strip-tape';stripTape.setAttribute('aria-hidden','true');
  const stripCaption=document.createElement('span');stripCaption.className='setup-strip-caption';stripCaption.setAttribute('aria-hidden','true');stripCaption.textContent='Snappy Baby';
  const stripWrapper=document.createElement('div');stripWrapper.className='setup-strip-wrap';const setupShotDots=$<HTMLDivElement>('#shotDots',studioProgress);setupShotDots.replaceWith(stripWrapper);stripWrapper.append(setupShotDots,stripTape,stripCaption);
  homeSettings.classList.add('studio-settings','setup-settings-card');
  const title=document.createElement('h2');title.className='studio-panel-title';title.textContent='Settings';
  const timingGroup=$('.timing-group',homeSettings);
  homeSettings.replaceChildren(title,timingGroup,$('.frame-setting',homeSettings),$('.mood-setting',homeSettings));
  const setupTemplateGroup = $('#setupFrameChoices', homeSettings);
  setupTemplateGroup.setAttribute('aria-labelledby', 'frameHeading');
  const setupMoodGroup = $('#setupMoodChoices', homeSettings);
  const setupMoodList = document.createElement('div');
  setupMoodList.className = 'filters start-filter-tray';
  setupMoodList.setAttribute('aria-labelledby', 'moodHeading');
  setupMoodGroup.append(setupMoodList);
  const studioTemplates = createChoiceGroup(setupTemplateGroup, TEMPLATES, 'start-template-choice', selectTemplate);
  const studioMoods = createChoiceGroup(setupMoodList, MOODS, 'filter-chip', selectMood);
  const personalizeTemplates = createChoiceGroup($('#themes'), TEMPLATES, 'personalize-tile', selectTemplate);
  const personalizeMoods = createChoiceGroup($('#filters'), MOODS, 'personalize-tile', selectMood);
  $('#cameraScreen').append(studioProgress);$('.app-shell').classList.add('setup-layout');
  const trustLine=document.createElement('p');trustLine.className='studio-trust-line';trustLine.innerHTML='Photos stay in your browser unless you choose to download or share them. <a href="#privacyPolicyDialog" id="studioPrivacyLink" aria-haspopup="dialog">Privacy</a>';$('.footer').replaceChildren(trustLine);
  const cameraShell=$('.camera-shell'),cameraView=$<HTMLElement>('#cameraView');
  const setupCameraArtwork=document.createElement('div');setupCameraArtwork.className='setup-camera-artwork';setupCameraArtwork.setAttribute('aria-hidden','true');setupCameraArtwork.innerHTML='<svg class="setup-curtain" viewBox="0 0 600 78" preserveAspectRatio="none"><path d="M0 0H600V52Q590 69 580 52Q570 69 560 52Q550 69 540 52Q530 69 520 52Q510 69 500 52Q490 69 480 52Q470 69 460 52Q450 69 440 52Q430 69 420 52Q410 69 400 52Q390 69 380 52Q370 69 360 52Q350 69 340 52Q330 69 320 52Q310 69 300 52Q290 69 280 52Q270 69 260 52Q250 69 240 52Q230 69 220 52Q210 69 200 52Q190 69 180 52Q170 69 160 52Q150 69 140 52Q130 69 120 52Q110 69 100 52Q90 69 80 52Q70 69 60 52Q50 69 40 52Q30 69 20 52Q10 69 0 52Z" fill="currentColor"/><path d="M0 52Q10 69 20 52Q30 69 40 52Q50 69 60 52Q70 69 80 52Q90 69 100 52Q110 69 120 52Q130 69 140 52Q150 69 160 52Q170 69 180 52Q190 69 200 52Q210 69 220 52Q230 69 240 52Q250 69 260 52Q270 69 280 52Q290 69 300 52Q310 69 320 52Q330 69 340 52Q350 69 360 52Q370 69 380 52Q390 69 400 52Q410 69 420 52Q430 69 440 52Q450 69 460 52Q470 69 480 52Q490 69 500 52Q510 69 520 52Q530 69 540 52Q550 69 560 52Q570 69 580 52Q590 69 600 52" fill="none" stroke="var(--line)" stroke-width="4"/></svg><svg class="setup-film-rail" viewBox="0 0 600 600" preserveAspectRatio="none"><path d="M10 0H38V600H10ZM562 0H590V600H562Z" fill="currentColor" opacity=".78"/><path d="M17 20h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm0 36h14v12H17zm545-540h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14zm0 36h14v12h-14z" fill="var(--card)"/></svg>';cameraView.append(setupCameraArtwork);
  const setupCurtainBand=document.createElement('div');setupCurtainBand.className='setup-curtain-band';setupCurtainBand.setAttribute('aria-hidden','true');const curtainSvg=setupCameraArtwork.querySelector('.setup-curtain');if(curtainSvg)setupCurtainBand.append(curtainSvg);setupCameraArtwork.className='setup-film-artwork';
  const setupFilmFrame=document.createElement('div');setupFilmFrame.className='setup-film-frame';cameraView.replaceWith(setupFilmFrame);setupFilmFrame.append(cameraView,setupCameraArtwork);cameraShell.insertBefore(setupCurtainBand,setupFilmFrame);
  const setupHeart=document.createElement('span');setupHeart.className='setup-heart-doodle';setupHeart.setAttribute('aria-hidden','true');setupHeart.innerHTML='<svg viewBox="0 0 32 32" fill="none"><path d="M16 27S3 19 4 10c1-6 9-7 12-1 3-6 11-5 12 1 1 9-12 17-12 17Z"/></svg>';cameraShell.append(setupHeart);
  const cameraControlToolbar=$<HTMLDivElement>('.camera-overlay-controls',cameraView);cameraControlToolbar.classList.add('camera-control-toolbar');cameraControlToolbar.setAttribute('role','group');cameraView.appendChild(cameraControlToolbar);
  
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
  function updateLiveFilter(): void {
    video.style.setProperty('--live-filter', getFilterCss(preferences.mood));
  }

  function syncPrintOptions(): void {
    const { template, mood, caption, date } = preferences;
    setChecked(studioTemplates, template.id);
    setChecked(personalizeTemplates, template.id);
    setChecked(studioMoods, mood);
    setChecked(personalizeMoods, mood);
    if (captionInput.value !== caption) captionInput.value = caption;
    showDateInput.checked = date;
    $('#datePreview').textContent = date ? localPrintDate(capturedAt) : '';
    cameraView.dataset.frame = template.frame === 'modern' ? 'minimal' : template.frame;
    cameraView.dataset.mood = mood;
    const shotDots = $('#shotDots');
    shotDots.dataset.frame = template.frame;
    shotDots.dataset.mood = mood;
    shotDots.style.setProperty('--preview-filter', getFilterCss(mood));
    photoChoices.style.setProperty('--preview-filter', getFilterCss(mood));
    updateLiveFilter();
  }

  function updatePrintOptions(): void {
    syncPrintOptions();
    storePrintPreferences();
    if (!personalizeScreen.hidden) queuePreview();
  }

  function selectTemplate(template: PrintTemplate): void {
    preferences.template = template;
    updatePrintOptions();
    announcePrint(template.name + ' template selected.');
  }

  function selectMood(mood: typeof MOODS[number]): void {
    preferences.mood = mood.id;
    updatePrintOptions();
    announcePrint(mood.name + ' mood selected.');
  }
  function setStatus(text:string):void{$('#status').textContent=text}
  function toast(text:string):void{const t=$('#toast');t.textContent=text;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2600)}
  let cameraAttempt=0;
  function stopCamera():void{video.pause();stopCameraStream(stream);stream=null;video.srcObject=null}
  async function prepareCamera(attempt:number):Promise<boolean>{const cameraStream=await requestCameraStream(facing);if(attempt!==cameraAttempt){stopCameraStream(cameraStream);throw new Error('Camera setup was cancelled.')}stream=cameraStream;await playCameraStream(video,cameraStream,facing);if(attempt!==cameraAttempt)throw new Error('Camera setup was cancelled.');fallback.classList.add('hidden');$('#cameraStatus').textContent='LIVE';updateLiveFilter();return true}
  async function startCamera():Promise<boolean>{const attempt=++cameraAttempt;try{return await prepareCamera(attempt)}catch{if(attempt===cameraAttempt){stopCamera();$('#cameraStatus').textContent='STUDIO VIEW';fallback.classList.remove('hidden');video.classList.add('hidden')}return false}}
  async function startRetakeCamera(signal: AbortSignal): Promise<void> {
    const attempt = ++cameraAttempt;
    let cancel: () => void = () => {};
    const cancelled = new Promise<never>((_, reject) => {
      cancel = () => reject(new DOMException('Retake canceled.', 'AbortError'));
      if (signal.aborted) cancel();
      else signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      await withTimeout(Promise.race([prepareCamera(attempt), cancelled]), 8000, 'Camera startup');
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }
  const switchCamera=$<HTMLButtonElement>('#switchCamera');
  const frontCameraIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="3"/><circle cx="12" cy="10" r="2.4"/><path d="M7.5 18c.8-2.3 2.3-3.5 4.5-3.5s3.7 1.2 4.5 3.5"/></svg>',rearCameraIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="3"/><circle cx="12" cy="12.5" r="4"/><circle cx="12" cy="12.5" r="1.5"/><path d="M7 5V3h4v2"/></svg>';
  function updateSwitchCameraLabel():void{const next=facing==='user'?'rear':'front';setControlIcon(switchCamera,facing==='user'?frontCameraIcon:rearCameraIcon,'Switch to '+next+' camera')}
  updateSwitchCameraLabel();switchCamera.addEventListener('click',async()=>{facing=facing==='user'?'environment':'user';updateSwitchCameraLabel();stopCamera();await startCamera();toast(facing==='user'?'Front camera':'Rear camera')});
const shotPoses=['Smile naturally','Look just above the lens','Try a peace sign','Silly face!'];let poseCoachTimer:ReturnType<typeof setTimeout>|null=null;function stopPoseCoach():void{if(poseCoachTimer)clearTimeout(poseCoachTimer);poseCoachTimer=null;$('#poseTip').classList.remove('is-visible')}function showPoseSuggestion(text:string):void{const tip=$('#poseTip');$('#poseTipText').textContent=text;tip.classList.remove('is-visible');void tip.offsetWidth;tip.classList.add('is-visible');if(poseCoachTimer)clearTimeout(poseCoachTimer);poseCoachTimer=setTimeout(()=>tip.classList.remove('is-visible'),3800)}function startPoseCoach():void{showPoseSuggestion(shotPoses[0])}
  function sound(freq=880,duration=.09):void{if(!soundEnabled)return;try{audioContext=audioContext||new(window.AudioContext||window.webkitAudioContext)();const o=audioContext.createOscillator(),g=audioContext.createGain();o.connect(g);g.connect(audioContext.destination);o.frequency.value=freq;o.type='sine';g.gain.setValueAtTime(.035,audioContext.currentTime);g.gain.exponentialRampToValueAtTime(.001,audioContext.currentTime+duration);o.start();o.stop(audioContext.currentTime+duration)}catch(error){console.warn('Audio feedback is unavailable:',error)}}
  function playShutterSound():void{if(!soundEnabled)return;try{audioContext=audioContext||new(window.AudioContext||window.webkitAudioContext)();if(audioContext.state==='suspended')void audioContext.resume();const now=audioContext.currentTime,oscillator=audioContext.createOscillator(),toneGain=audioContext.createGain(),noiseBuffer=audioContext.createBuffer(1,Math.ceil(audioContext.sampleRate*.065),audioContext.sampleRate),noiseData=noiseBuffer.getChannelData(0);for(let i=0;i<noiseData.length;i++)noiseData[i]=(Math.random()*2-1)*(1-i/noiseData.length);const noise=audioContext.createBufferSource(),filter=audioContext.createBiquadFilter(),noiseGain=audioContext.createGain();noise.buffer=noiseBuffer;filter.type='lowpass';filter.frequency.setValueAtTime(2600,now);noise.connect(filter);filter.connect(noiseGain);noiseGain.connect(audioContext.destination);noiseGain.gain.setValueAtTime(.0001,now);noiseGain.gain.exponentialRampToValueAtTime(.075,now+.004);noiseGain.gain.exponentialRampToValueAtTime(.0001,now+.065);oscillator.type='triangle';oscillator.frequency.setValueAtTime(1350,now);oscillator.frequency.exponentialRampToValueAtTime(360,now+.055);oscillator.connect(toneGain);toneGain.connect(audioContext.destination);toneGain.gain.setValueAtTime(.0001,now);toneGain.gain.exponentialRampToValueAtTime(.04,now+.003);toneGain.gain.exponentialRampToValueAtTime(.0001,now+.06);noise.start(now);noise.stop(now+.07);oscillator.start(now);oscillator.stop(now+.065)}catch(error){console.warn('Shutter sound is unavailable:',error)}}
  function wait(ms:number):Promise<void>{
    const skipPrintDelay=document.body.classList.contains('is-printing')&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return new Promise(resolve=>setTimeout(resolve,skipPrintDelay?0:ms));
  }
  function waitForSession(ms:number,signal:AbortSignal):Promise<void>{return new Promise((resolve,reject)=>{if(signal.aborted){reject(new DOMException('Session canceled.','AbortError'));return}const finish=()=>{signal.removeEventListener('abort',cancel);resolve()},timer=setTimeout(finish,ms),cancel=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);reject(new DOMException('Session canceled.','AbortError'))};signal.addEventListener('abort',cancel,{once:true})})}
  function runPrintFeed():Promise<void>{
    const paper=$('.print-paper'),reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(reducedMotion){paper.style.transform='none';paper.style.opacity='1';return Promise.resolve()}
    const start=performance.now(),duration=650;
    return new Promise<void>(resolve=>{
      const frame:FrameRequestCallback=now=>{
        const progress=Math.min(1,(now-start)/duration),eased=1-Math.pow(1-progress,3);
        paper.style.transform='translateY('+((-82+82*eased).toFixed(2))+'%)';
        paper.style.opacity=String(eased);
        if(progress<1)requestAnimationFrame(frame);else resolve();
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
    const thumbs = $('#shotDots');
    thumbs.style.setProperty('--shot-count', String(photoCount));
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
  }
  function requireCanvasContext(canvas:HTMLCanvasElement):CanvasRenderingContext2D{const context=canvas.getContext('2d');if(!context)throw new Error('A 2D canvas context is not available.');return context}
  async function capture():Promise<string>{
    const videoWidth=video.videoWidth||800,videoHeight=video.videoHeight||1000;
    const sourceWidth=videoWidth,sourceHeight=videoHeight,scale=Math.min(1,1200/Math.max(sourceWidth,sourceHeight)),width=Math.max(1,Math.round(sourceWidth*scale)),height=Math.max(1,Math.round(sourceHeight*scale)),canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;const context=requireCanvasContext(canvas);
    if(video.videoWidth){if(facing==='user'){context.translate(width,0);context.scale(-1,1)}context.drawImage(video,0,0,width,height)}else{const background=context.createLinearGradient(0,0,width,height);background.addColorStop(0,'#ead8ce');background.addColorStop(.56,'#f5e6dc');background.addColorStop(1,'#cad8cf');context.fillStyle=background;context.fillRect(0,0,width,height);context.fillStyle='#f3eee5';context.beginPath();context.ellipse(width*.5,height*.85,width*.34,height*.35,0,0,Math.PI*2);context.fill();context.fillStyle='#d5a087';context.beginPath();context.ellipse(width*.5,height*.39,width*.18,height*.2,0,0,Math.PI*2);context.fill();context.fillStyle='#44352f';context.beginPath();context.ellipse(width*.5,height*.3,width*.2,height*.14,Math.PI,0,Math.PI);context.fill();context.fillStyle='#f4f0e7';context.fillRect(width*.42,height*.57,width*.16,height*.16)}
    const thumbnail=document.createElement('canvas');thumbnail.width=320;thumbnail.height=400;const thumbnailContext=requireCanvasContext(thumbnail);thumbnailContext.drawImage(canvas,0,0,thumbnail.width,thumbnail.height);
    const bitmapTask='createImageBitmap'in window?createImageBitmap(canvas):undefined;
    const blob=await canvasToBlob(canvas,'image/jpeg',.9);
    if(!blob)throw new Error('The captured photo could not be encoded.');
    const source=URL.createObjectURL(blob);photoThumbnailCache.set(source,thumbnail);void loadPhoto(source,blob,bitmapTask).catch(error=>console.error('[booth error] background photo decode',error));
    return source;
  }
  async function showPrintTheater():Promise<void>{
    const theater=$('#printTheater'),paper=$('.print-paper'),title=$('.print-title h1'),subtitle=$('.print-title p'),printStatus=$<HTMLElement>('#printStatus'),cameraScreen=$('#cameraScreen'),stripImage=$<HTMLImageElement>('#printStripImage');
    const buildId=++resultBuildId;
    if(resultDeadline)clearTimeout(resultDeadline);
    hidePersonalize();
    cameraScreen.hidden=true;
    if(stripObjectUrl){stripImage.removeAttribute('src');revokeResultUrl()}
    stripImage.hidden=true;paper.style.transform='translateY(-82%)';paper.style.opacity='0';
    title.textContent='Your keepsake is ready.';subtitle.textContent='Fresh from the booth.';
    theater.classList.remove('feeding','printed','released','print-complete','has-error');theater.classList.add('is-building');
    $('#printErrorActions').hidden=true;
    theater.hidden=false;theater.classList.add('open','processing');theater.setAttribute('aria-hidden','false');
    $('.print-theater-inner', theater).prepend(stepper);
    setScreenVisibility('booth', false);
    document.body.classList.add('is-printing');
    printStatus.textContent='Developing your strip...';
    setCurrentStep('done');
    const failBuild=(error:unknown):void=>{
      if(buildId!==resultBuildId||theater.classList.contains('has-error'))return;
      console.error('[booth error] Preparing your keepsake failed',error);
      if(resultDeadline)clearTimeout(resultDeadline);resultDeadline=null;
      resultBuildId++;
      theater.classList.remove('is-building','feeding','processing','printed','released','print-complete');theater.classList.add('has-error');
      stripImage.hidden=true;stripImage.removeAttribute('src');revokeResultUrl();invalidateStripOutput();
      title.textContent="We couldn't finish your strip. Your photos are safe. Try again or retake the last photo.";subtitle.textContent='';
      printStatus.textContent='';$('#printErrorActions').hidden=false;
    };
    stripImage.onerror=()=>failBuild(new Error('The result preview image failed to load.'));
    const deadlineTask=new Promise<never>((_,reject)=>{resultDeadline=setTimeout(()=>{const error=new Error('Preparing your keepsake timed out after 8000ms.');failBuild(error);reject(error)},8000)});
    const buildTask=(async()=>{
      const renderTask=renderStrip();
      theater.classList.remove('processing');theater.classList.add('feeding');
      const feedTask=runPrintFeed();
      await renderTask;
      if(buildId!==resultBuildId) return;
      if(renderError)throw renderError;
      const canvas=$('#stripCanvas');
      const previewScale=Math.min(1,1200/Math.max(canvas.width,canvas.height)),previewCanvas=document.createElement('canvas');
      previewCanvas.width=Math.max(1,Math.round(canvas.width*previewScale));previewCanvas.height=Math.max(1,Math.round(canvas.height*previewScale));
      const previewContext=requireCanvasContext(previewCanvas);previewContext.drawImage(canvas,0,0,previewCanvas.width,previewCanvas.height);
      stripImage.width=previewCanvas.width;stripImage.height=previewCanvas.height;
      const previewBlob=await withTimeout(canvasToBlob(previewCanvas,'image/webp',.92),7000,'Print preview encoding');
      if(buildId!==resultBuildId)return;
      if(!previewBlob)throw new Error('Canvas.toBlob returned null for the result preview.');
      stripObjectUrl=URL.createObjectURL(previewBlob);
      stripImage.src=stripObjectUrl;
      try{await withTimeout(stripImage.decode(),2500,'Result image decode')}catch(error){throw new Error('The result image could not be decoded: '+String(error))}
      if(buildId!==resultBuildId)return;
      stripImage.hidden=false;theater.classList.remove('processing');
      await feedTask;
      if(buildId===resultBuildId){theater.classList.remove('is-building','feeding');theater.classList.add('printed','released','print-complete');printStatus.textContent='Your photo strip is ready';setStatus('')}
    })();
    try{await Promise.race([buildTask,deadlineTask]);if(buildId===resultBuildId){if(resultDeadline)clearTimeout(resultDeadline);resultDeadline=null}}
    catch(error){failBuild(error)}
  }
  // Keep countdown, capture, retakes, and the print handoff on one flow.
  async function session(retakeIndex?:number, returnToPersonalize = false):Promise<void>{
    if(busy)return;
    const targetIndex=retakeIndex??0,retaking=retakeIndex!==undefined&&Number.isInteger(targetIndex)&&targetIndex>=0&&targetIndex<photos.length;
    if(retakeIndex!==undefined&&!retaking)return;
    if(retaking){
      hidePersonalize();
      const theater=$('#printTheater');
      theater.classList.remove('open','processing','feeding','printed','released','print-complete');
      resultBuildId++;if(resultDeadline)clearTimeout(resultDeadline);resultDeadline=null;
      const resultImage=$<HTMLImageElement>('#printStripImage');resultImage.hidden=true;resultImage.removeAttribute('src');revokeResultUrl();
      theater.hidden=true;theater.setAttribute('aria-hidden','true');$('#cameraScreen').hidden=false;
      document.body.classList.remove('is-printing');
      setScreenVisibility('booth', true);
      placeStepperInBooth();
      setCurrentStep('shoot');
    }
    let retakeMessage = '';
    let openingRetakeCamera = false;
    busy=true;activeSession=new AbortController();const sessionSignal=activeSession.signal;setStartState(retaking?'Retaking...':'Starting...',retaking?'Retaking a photo':'Photo session starting');
    cancelSessionButton.hidden=false;cancelSessionButton.disabled=false;cancelSessionButton.textContent='Cancel session';
    const captureOptions=[...timingGroup.querySelectorAll<HTMLInputElement|HTMLSelectElement>('input,select'),flashToggle,guideToggle,shotSoundToggle,$<HTMLButtonElement>('#switchCamera')];
    if (returnToPersonalize) captureOptions.push(...studioTemplates.values(), ...studioMoods.values());
    const setCaptureControls=(disabled:boolean):void=>captureOptions.forEach(control=>control.disabled=disabled);
    setCaptureControls(true);
    if(!retaking){clearCapturedPhotos();invalidateStripOutput()}
    shutter.disabled=true;updateProgress(retaking?targetIndex:0);
    try{
      if (!stream) {
        if (returnToPersonalize) {
          openingRetakeCamera = true;
          await startRetakeCamera(sessionSignal);
          openingRetakeCamera = false;
        } else if (!await startCamera()) {
          throw new Error('The camera could not be restarted.');
        }
        startLightingCheck();
      }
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
      stopPoseCoach();stopLightingCheck();stopCamera();video.style.removeProperty('--live-filter');
      if (!retaking) capturedAt=new Date();
      setStatus(retaking?'Photo retaken. Preparing your keepsake...':'Preparing your keepsake...');setStartState('Developing...','Developing photo strip');
      $('#progressText').textContent='All '+photoCount+' photos captured';
      if (!retaking) openPersonalize();
      else if (!returnToPersonalize) await showPrintTheater();
    }catch(error){
      $('#countdown').classList.remove('show');
      if(sessionSignal.aborted){retakeMessage = 'Retake canceled. Your original photo is still in the strip.';setStatus(retaking?'Retake canceled. Your photos are safe.':'Session canceled. Your captured photos are safe.')}
      else if (returnToPersonalize) {
        retakeMessage = openingRetakeCamera
          ? 'Could not open the camera. Connect a camera or allow access in your browser, then try again.'
          : 'Retake did not finish. Your original photo is still in the strip.';
      }
      else{console.error('Photobooth session failed:',error);setStatus('That shot did not finish. Please try again.');toast('The photo session was interrupted. Please try again.')}
    }finally{
      cancelSessionButton.hidden=true;cancelSessionButton.disabled=false;cancelSessionButton.textContent='Cancel session';
      setCaptureControls(false);busy=false;shutter.disabled=false;setStartState('Start','Start photo session');if(activeSession?.signal===sessionSignal)activeSession=null;updateProgress(photos.length);
      if (returnToPersonalize) {
        cameraAttempt++;
        stopPoseCoach();
        stopLightingCheck();
        stopCamera();
        openPersonalize(targetIndex, retakeMessage);
        if (!retakeMessage) announcePrint('Photo ' + (targetIndex + 1) + ' replaced.');
      }
    }
  }
  shutter.addEventListener('click',()=>{setCurrentStep('shoot');void session()});
  function setStartState(label:string,accessibleLabel:string):void{const text=shutter.querySelector<HTMLElement>('.start-button-label');if(text)text.textContent=label;else shutter.textContent=label;shutter.setAttribute('aria-label',accessibleLabel)}
  const isEditingTarget=(target:EventTarget|null):boolean=>target instanceof HTMLElement&&(target.isContentEditable||Boolean(target.closest('input,textarea,select,[contenteditable="true"]')));
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&busy){event.preventDefault();if(!cancelSessionButton.disabled)cancelSessionButton.click();return}
    if(isEditingTarget(event.target)||event.altKey||event.ctrlKey||event.metaKey||(!shortcutsPopover.hidden)||(!photoZoom.hidden)||$('#boothApp').classList.contains('hidden')||$('#printTheater').classList.contains('open'))return;
    if (!personalizeScreen.hidden || event.defaultPrevented || busy) return;
    if(event.key===' '){
      if(event.repeat||event.target instanceof HTMLButtonElement)return;
      event.preventDefault();
      if(!busy){setCurrentStep('shoot');void session()}
    }else if(event.key.toLowerCase()==='r'){
      if(photos.length&&!busy)void session(Math.min(photoCount,photos.length)-1);
    }else if(event.key.toLowerCase()==='f'){
      if(!busy)flashToggle.click();
    }else if(event.key==='ArrowRight'||event.key==='ArrowLeft'){
      const current=MOODS.findIndex(mood => mood.id === preferences.mood),step=event.key==='ArrowRight'?1:-1;
      event.preventDefault();
      selectMood(MOODS[(current+step+MOODS.length)%MOODS.length]);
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
  syncPrintOptions();
  let renderError: unknown = null;
  const photoImageCache=new Map<string,Promise<DecodedPhoto>>();
  function loadPhoto(src:string,blob?:Blob,bitmapTask?:Promise<ImageBitmap>):Promise<DecodedPhoto>{
    const cached=photoImageCache.get(src);if(cached)return cached;
    const imagePromise:Promise<DecodedPhoto>=(async()=>{
      if(bitmapTask||blob&&'createImageBitmap'in window){
        const bitmapPromise=bitmapTask??createImageBitmap(blob!);
        try{return await withTimeout(bitmapPromise,3200,'Photo bitmap decode')}
        catch(error){console.warn('Bitmap decode failed; using image fallback.',error);void bitmapPromise.then(bitmap=>bitmap.close(),()=>{})}
      }
      return withTimeout(new Promise<HTMLImageElement>((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('Could not load captured photo.'));image.src=src}),4300,'Photo image decode');
    })();
    const tracked=imagePromise.catch(error=>{photoImageCache.delete(src);console.error('[booth error] photo decode rejected',error);throw error});
    photoImageCache.set(src,tracked);return tracked;
  }
  function disposePhoto(src:string):void{const imagePromise=photoImageCache.get(src);if(imagePromise)void imagePromise.then(image=>{if(image instanceof ImageBitmap)image.close()}).catch(()=>{});photoImageCache.delete(src);photoThumbnailCache.delete(src);if(src.startsWith('blob:'))URL.revokeObjectURL(src)}
  function clearCapturedPhotos():void{photos.forEach(disposePhoto);photos=[]}
  const printTheater = $('#printTheater');
  let stripObjectUrl: string | null = null;
  let exportObjectUrl: string | null = null;
  let resultBuildId = 0, resultDeadline: ReturnType<typeof setTimeout> | null = null;
  let previewCache: { key: string; ready: Promise<void> } | undefined;
  let exportCache: { key: string; ready: Promise<Blob> } | undefined;
  let thumbnailKey = '';
  let templateThumbnailCount = 0;
  const printFonts = loadPrintFonts(CAPTION_DEFAULT).catch(() => { /* Keep custom captions usable with fallback glyphs. */ });

  function printSnapshot() {
    return {
      sources: [...photos],
      template: preferences.template,
      mood: preferences.mood,
      caption: preferences.caption.slice(0, CAPTION_LIMIT).trim(),
      date: preferences.date ? localPrintDate(capturedAt) : '',
    };
  }

  function revokeResultUrl(): void {
    if (stripObjectUrl) {
      $<HTMLImageElement>('#printStripImage').removeAttribute('src');
      URL.revokeObjectURL(stripObjectUrl);
      stripObjectUrl = null;
    }
    if (exportObjectUrl) {
      URL.revokeObjectURL(exportObjectUrl);
      exportObjectUrl = null;
    }
  }

  function downloadCurrentPrint(blob: Blob, name: string): void {
    exportObjectUrl ??= URL.createObjectURL(blob);
    downloadStripUrl(exportObjectUrl, name);
  }

  function invalidateStripOutput(): void {
    previewCache = undefined;
    exportCache = undefined;
    revokeResultUrl();
  }

  async function preparePrint(snapshot: ReturnType<typeof printSnapshot>): Promise<DecodedPhoto[]> {
    const [images] = await Promise.all([
      withTimeout(Promise.all(snapshot.sources.map(src => loadPhoto(src))), 6500, 'Strip photo decoding'),
      printFonts,
    ]);
    return images;
  }

  function paintSnapshot(canvas: HTMLCanvasElement, snapshot: ReturnType<typeof printSnapshot>, images: DecodedPhoto[], width: number): void {
    paintStrip(canvas, snapshot.template, images, getFilterCss(snapshot.mood), snapshot.caption, snapshot.date, width);
  }

  function renderStrip(): Promise<void> {
    const snapshot = printSnapshot();
    const key = JSON.stringify(snapshot);
    if (previewCache?.key === key) return previewCache.ready;
    renderError = null;
    const ready = preparePrint(snapshot).then(images => {
      if (previewCache?.key !== key) return;
      const canvas = $('#stripCanvas');
      paintSnapshot(canvas, snapshot, images, PREVIEW_WIDTH);
      const details = [snapshot.template.name + ' photo strip', snapshot.caption, snapshot.date].filter(Boolean).join(', ');
      canvas.setAttribute('aria-label', details);
      $<HTMLImageElement>('#printStripImage').alt = details;
      $('#personalizeRenderError').hidden = true;
    }).catch(error => {
      if (previewCache?.key !== key) return;
      renderError = error;
      previewCache = undefined;
      $('#personalizeRenderError').hidden = false;
      console.error('Could not render the photo strip:', error);
    });
    previewCache = { key, ready };
    return ready;
  }

  function queuePreview(): void {
    if (previewRequest) return;
    previewRequest = requestAnimationFrame(() => {
      previewRequest = 0;
      if (!personalizeScreen.hidden) void renderStrip();
    });
  }

  function refreshPersonalizeThumbnails(): void {
    if (templateThumbnailCount !== photos.length) {
      templateThumbnailCount = photos.length;
      for (const template of TEMPLATES) {
        const button = personalizeTemplates.get(template.id);
        button?.querySelector('canvas')?.remove();
        button?.prepend(drawTemplateThumbnail(template, photos.length));
      }
    }
    const key = photos.join('|');
    if (thumbnailKey === key) return;
    thumbnailKey = key;
    photoChoices.replaceChildren(...photos.map((src, index) => {
      const item = document.createElement('div');
      const img = new Image();
      img.src = src;
      img.alt = 'Photo ' + (index + 1) + ' of ' + photos.length;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Retake';
      button.dataset.retake = String(index);
      button.setAttribute('aria-label', 'Retake photo ' + (index + 1));
      button.addEventListener('click', () => { void session(index, true); });
      item.append(img, button);
      return item;
    }));

    const first = photos[0];
    if (!first) return;
    void loadPhoto(first).then(image => {
      if (thumbnailKey !== key) return;
      for (const mood of MOODS) {
        const tile = personalizeMoods.get(mood.id);
        if (!tile) continue;
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        canvas.setAttribute('aria-hidden', 'true');
        const ctx = requireCanvasContext(canvas);
        ctx.filter = mood.filter;
        drawCover(ctx, image, { x: 0, y: 0, w: 64, h: 64 });
        tile.querySelector('canvas')?.remove();
        tile.prepend(canvas);
      }
    }).catch(error => console.error('Could not render mood thumbnails:', error));
  }

  function hidePersonalize(): void {
    personalizeScreen.hidden = true;
    $('#boothApp').classList.remove('personalizing');
    cancelAnimationFrame(previewRequest);
    previewRequest = 0;
  }

  function openPersonalize(retakeIndex?: number, message = ''): void {
    const returningFromRetake = retakeIndex !== undefined;
    if (!returningFromRetake) previousPreferences = { ...preferences };
    resultBuildId++;
    if (resultDeadline) clearTimeout(resultDeadline);
    resultDeadline = null;
    printTheater.hidden = true;
    printTheater.classList.remove('open', 'feeding', 'printed', 'released', 'print-complete');
    printTheater.setAttribute('aria-hidden', 'true');
    revokeResultUrl();
    document.body.classList.remove('is-printing');
    $('#cameraScreen').hidden = true;
    setScreenVisibility('booth', true);
    $('#boothApp').classList.add('personalizing');
    personalizeScreen.hidden = false;
    setCurrentStep('customize');
    placeStepperInBooth();
    syncPrintOptions();
    refreshPersonalizeThumbnails();
    const retakeStatus = $('#personalizeRetakeError');
    retakeStatus.textContent = message;
    retakeStatus.hidden = !message;
    if (!returningFromRetake) $('.personalize-options').scrollTop = 0;
    const focus = returningFromRetake ? photoChoices.querySelector<HTMLElement>('[data-retake="' + retakeIndex + '"]') : $('#personalizeTitle');
    focus?.focus({ preventScroll: !returningFromRetake });
    void renderStrip();
  }

  function finishPersonalize(apply: boolean): void {
    if (personalizeScreen.hidden) return;
    if (!apply) preferences = { ...previousPreferences };
    preferences.caption = preferences.caption.trim();
    syncPrintOptions();
    storePrintPreferences();
    hidePersonalize();
    void showPrintTheater().then(() => {
      if (printTheater.classList.contains('print-complete')) $('#printSave').focus({ preventScroll: true });
    });
  }

  captionInput.addEventListener('input', () => {
    preferences.caption = captionInput.value.slice(0, CAPTION_LIMIT);
    storePrintPreferences();
    queuePreview();
  });
  showDateInput.addEventListener('change', () => {
    preferences.date = showDateInput.checked;
    updatePrintOptions();
    announcePrint(preferences.date ? 'Date added.' : 'Date removed.');
  });
  $('#personalizeBack').addEventListener('click', () => finishPersonalize(false));
  $('#personalizeDone').addEventListener('click', () => finishPersonalize(true));
  $('#personalizeReset').addEventListener('click', () => {
    preferences = { ...defaultPreferences };
    updatePrintOptions();
    announcePrint('Print settings reset.');
  });
  $('#retryPrint').addEventListener('click', () => { void showPrintTheater(); });
  $('#retakeLastPhoto').addEventListener('click', () => { if (photos.length) void session(photos.length - 1); });
  $('#printCustomize').addEventListener('click', () => {
    if (printTheater.classList.contains('print-complete')) openPersonalize();
  });
  async function startNewStrip():Promise<void>{
    printTheater.classList.remove('open','processing','feeding','printed','released','print-complete');
    resultBuildId++;if(resultDeadline)clearTimeout(resultDeadline);resultDeadline=null;
    const resultImage=$<HTMLImageElement>('#printStripImage');resultImage.hidden=true;resultImage.removeAttribute('src');revokeResultUrl();
    printTheater.hidden=true;printTheater.setAttribute('aria-hidden','true');$('#cameraScreen').hidden=false;
    hidePersonalize();
    document.body.classList.remove('is-printing');
    setScreenVisibility('booth', true);
    photoChoices.replaceChildren();
    thumbnailKey = '';
    $('#stripCanvas').width = 0;
    clearCapturedPhotos();invalidateStripOutput();
    placeStepperInBooth();
    setCurrentStep('setup');
    updateProgress(0);
    $('#progressText').textContent='Your strip';
    setStatus('Restarting your camera...');
    window.scrollTo({top:0,behavior:'smooth'});
    if(await startCamera()){startLightingCheck();startPoseCoach();setStatus('')}
    shutter.focus({preventScroll:true});
  }
  $('#printTakeAnother').addEventListener('click',()=>{
    if(!printTheater.classList.contains('print-complete'))return;
    if(window.confirm('Start another session? This will discard your current photo strip.'))void startNewStrip();
  });
  function confetti(){const box=$('#confetti');box.innerHTML='';const colors=['#f1b8b1','#e8cf9e','#b6cbb8','#d7b9d0','#f2dcaa'];for(let i=0;i<70;i++){const el=document.createElement('i');el.style.left=Math.random()*100+'%';el.style.background=colors[i%colors.length];el.style.animationDelay=Math.random()*.75+'s';el.style.animationDuration=(1.6+Math.random()*1.4)+'s';el.style.transform=`rotate(${Math.random()*360}deg)`;box.appendChild(el)}setTimeout(()=>box.innerHTML='',3400)}
  async function canvasBlob(): Promise<Blob | null> {
    const snapshot = printSnapshot();
    const key = JSON.stringify(snapshot);
    if (exportCache?.key !== key) {
      const ready = preparePrint(snapshot).then(async images => {
        const canvas = document.createElement('canvas');
        paintSnapshot(canvas, snapshot, images, EXPORT_WIDTH);
        const blob = await canvasToBlob(canvas);
        if (!blob) throw new Error('Could not encode the photo strip.');
        return blob;
      });
      exportCache = { key, ready };
    }
    const task = exportCache;
    try {
      return await task.ready;
    } catch (error) {
      if (exportCache === task) exportCache = undefined;
      console.error('Photo strip export failed:', error);
      toast('The strip could not be exported. Please try again.');
      return null;
    }
  }
  $('#printSave').addEventListener('click', async () => {
    const buildId = resultBuildId;
    const name = 'snappy-baby-' + Date.now() + '.png';
    let pickerTask: Promise<SavePickerResult> | undefined;
    try {
      pickerTask = window.showSaveFilePicker?.({
        suggestedName: name,
        types: [{ description: 'PNG photo strip', accept: { 'image/png': ['.png'] } }],
      }).then(
        handle => ({ handle }),
        (error: unknown) => ({ error }),
      );
    } catch { /* Use the browser download when the picker is unavailable. */ }

    const blob = await canvasBlob();
    if (!blob) return;
    const picker = await pickerTask;
    if (picker && 'handle' in picker) {
      try {
        const writable = await picker.handle.createWritable();
        await writable.write(blob);
        await writable.close();
        confetti();
        toast('Photo strip saved to your computer ✨');
        return;
      } catch {
        toast('Could not write the file. Downloading it instead.');
      }
    } else if (picker && errorName(picker.error) === 'AbortError') {
      return;
    }
    if (buildId !== resultBuildId) return;
    downloadCurrentPrint(blob, name);
    confetti();
    toast('Photo strip downloaded ✨');
  });
  $('#printShare').addEventListener('click', async () => {
    const buildId = resultBuildId;
    const blob = await canvasBlob();
    if (!blob || buildId !== resultBuildId) return;
    const file = new File([blob], 'snappy-baby-' + Date.now() + '.png', { type: 'image/png' });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'My Snappy Baby strip' });
      } else {
        downloadCurrentPrint(blob, file.name);
        toast('Image downloaded — it is ready to share');
      }
    } catch (error) {
      if (errorName(error) !== 'AbortError') toast('Sharing is unavailable in this browser');
    }
  });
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
      else if (photoZoom.hidden && !event.defaultPrevented) finishPersonalize(false);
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
