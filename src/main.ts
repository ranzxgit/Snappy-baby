import './styles/styles.css';
import { playCameraStream, requestCameraStream, stopCameraStream } from './camera';
import { getFilterCss, MOODS, restoreMood } from './filters';
import type { Filter } from './filters';
import { canvasToBlob, downloadStripUrl } from './strip';
import { setScreenVisibility } from './screens/flow';
import type { CameraFacing } from './types';
import { CAPTION_DEFAULT, CAPTION_LIMIT, drawCover, drawTemplateThumbnail, HEADER_LIMIT, loadPrintFonts, localPrintDate, paintStrip, PHOTO_LABEL_LIMIT, PREVIEW_WIDTH, printExportWidth, TEMPLATES } from './print-design';
import type { DecodedPhoto, PrintTemplate, PrintText } from './print-design';
import sampleSelfie from '../assets/sample-doodle-selfie.svg';
import sampleHeart from '../assets/sample-doodle-loving.svg';
import sampleSitting from '../assets/sample-doodle-sitting.svg';
import sampleDance from '../assets/sample-doodle-moshing.svg';

type SavePickerResult = { handle: SaveFileHandle } | { error: unknown };
type BoothStep = 'setup' | 'shoot' | 'customize' | 'done';
type PrintPreferences = {
  template: PrintTemplate;
  paper?: string;
  mood: Filter;
  caption: string;
  compactCaption: string;
  photoLabel: string | null;
  headerText: string | null;
  date: boolean;
};

const PREFERENCES_KEY = 'snappy-baby-print';
const defaultPreferences: PrintPreferences = {
  template: TEMPLATES[0], mood: 'original', caption: CAPTION_DEFAULT, compactCaption: '', photoLabel: null, headerText: null, date: false,
};

function readPrintPreferences(): PrintPreferences {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? 'null');
    if (raw && typeof raw === 'object') {
      const saved = raw as Partial<Record<keyof PrintPreferences, unknown>>;
      return {
        template: TEMPLATES.find(template => template.id === saved.template) ?? defaultPreferences.template,
        paper: typeof saved.paper === 'string' && /^#[0-9a-f]{6}$/i.test(saved.paper) ? saved.paper : undefined,
        mood: restoreMood(saved.mood),
        caption: typeof saved.caption === 'string' ? saved.caption.slice(0, CAPTION_LIMIT) : CAPTION_DEFAULT,
        compactCaption: typeof saved.compactCaption === 'string' ? saved.compactCaption.slice(0, CAPTION_LIMIT) : '',
        photoLabel: typeof saved.photoLabel === 'string' ? saved.photoLabel.slice(0, PHOTO_LABEL_LIMIT) : null,
        headerText: typeof saved.headerText === 'string' ? saved.headerText.slice(0, HEADER_LIMIT) : null,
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
  function $(selector:'#caption'|'#photoLabel'|'#showDate',root?:ParentNode):HTMLInputElement;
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
    currentStep=step;
    $('.app-shell').classList.toggle('setup-layout',step==='setup'||step==='shoot');
    renderStepper();
  }
  function placeStepperInBooth():void{const header=$('.topbar');if(stepper.parentElement!==header)header.insertBefore(stepper,$('.top-right'))}
  renderStepper();
  stepItems.find(({step})=>step==='setup')?.button.addEventListener('click',()=>{
    if(busy||photos.length||currentStep==='setup')return;
    setCurrentStep('setup');
    $<HTMLInputElement>('input[name="studioCountdown"]:checked',$('#timingControls')).focus({preventScroll:true});
  });
  const homeSettings = $('#cameraScreen .settings');
  $('#cameraScreen').prepend(homeSettings);
  const personalizeScreen = $('#personalizeScreen');
  const captionInput = $('#caption');
  const photoLabelInput = $('#photoLabel');
  const headerInput = $<HTMLInputElement>('#headerText');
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
  homeSettings.innerHTML = `
    <div class="studio-settings-heading">
      <h2 class="studio-panel-title">Customize</h2>
      <button id="resetStudio" type="button"><span aria-hidden="true">↺</span> Reset</button>
    </div>
    <fieldset class="studio-ratios">
      <legend>Aspect ratio</legend>
      <div><label><input class="visually-hidden" type="radio" name="studioRatio" value="Print" checked><span>Print</span></label><label><input class="visually-hidden" type="radio" name="studioRatio" value="1:1" ><span>1:1</span></label><label><input class="visually-hidden" type="radio" name="studioRatio" value="4:3" ><span>4:3</span></label><label><input class="visually-hidden" type="radio" name="studioRatio" value="9:16" ><span>9:16</span></label><label><input class="visually-hidden" type="radio" name="studioRatio" value="Full" ><span>Full</span></label></div>
    </fieldset>
    <div id="studioLayout"><label>Layout<select id="photoCountSelect"><option value="1">Single</option><option value="2">Duo</option><option value="4" selected>Strip</option><option value="grid">Grid</option></select></label></div>
    <div id="timingControls" class="studio-timing">
      <div class="studio-setting">
        <fieldset class="capture-setting countdown-setting">
          <legend>Countdown</legend>
          <div class="countdown-options">
            <label><input class="visually-hidden" type="radio" name="studioCountdown" value="0"><span>Off</span></label>
            <label><input class="visually-hidden" type="radio" name="studioCountdown" value="3" checked><span>3 sec</span></label>
            <label><input class="visually-hidden" type="radio" name="studioCountdown" value="5"><span>5 sec</span></label>
            <label><input class="visually-hidden" type="radio" name="studioCountdown" value="10"><span>10 sec</span></label>
          </div>
        </fieldset>
      </div>
      <div class="studio-setting"><label>Time between shots<select id="shotIntervalSelect"><option value="1">1 second</option><option value="2" selected>2 seconds</option><option value="3">3 seconds</option></select></label></div>
    </div>
    <section class="studio-setting studio-look" aria-labelledby="studioLookHeading">
      <h3 id="studioLookHeading" class="visually-hidden">Look</h3>
      <button class="studio-picker-toggle" type="button" id="studioTemplatesToggle" popovertarget="studioTemplatePicker"> <span>◫ &nbsp; Design print</span> <strong id="studioTemplateValue"></strong></button>
      <div class="filter-heading">
        <h3>Filter</h3><span class="visually-hidden" id="studioMoodValue"></span>
        <button type="button" id="studioMoodsToggle" popovertarget="studioMoodPicker" aria-label="View all filters">View all</button>
        <button type="button" id="prevMood" aria-label="Previous filters">‹</button>
        <button type="button" id="nextMood" aria-label="Next filters">›</button>
      </div>
      <div id="filterSamples"></div>
      <fieldset class="studio-colors"><legend>Frame color</legend>
        <div id="paperSwatches"><label class="custom-paper"><input type="color" id="customPaper" aria-label="Custom frame color"></label></div>
      </fieldset>
      <label class="studio-date">Date stamp<input type="checkbox" id="studioDate" role="switch"></label>
      <div class="studio-picker" id="studioTemplatePicker" popover aria-labelledby="studioTemplateHeading">
        <h3 id="studioTemplateHeading">Template</h3>
        <div id="setupFrameChoices" class="studio-template-choices" aria-labelledby="studioTemplateHeading"></div>
      </div>
      <div class="studio-picker" id="studioMoodPicker" popover aria-labelledby="studioMoodHeading">
        <h3 id="studioMoodHeading">Mood</h3>
        <div id="setupMoodChoices" class="studio-mood-choices" aria-labelledby="studioMoodHeading"></div>
      </div>
    </section>`;
  // Keep the selects consumed by the existing flow, while exposing accessible radio chips.
  function makeSetupRadioChips(selectId:string,name:string,legendText:string,values:string[],labels:string[]):void{
    const select=$<HTMLSelectElement>('#'+selectId),control=select.parentElement,fieldset=document.createElement('fieldset'),legend=document.createElement('legend'),group=document.createElement('div');
    fieldset.className='capture-setting setup-radio-setting';legend.textContent=legendText;group.className='setup-radio-options';
    select.classList.add('visually-hidden');select.setAttribute('aria-hidden','true');select.tabIndex=-1;
    values.forEach((value,index)=>{const label=document.createElement('label'),input=document.createElement('input'),text=document.createElement('span');input.className='visually-hidden';input.type='radio';input.name=name;input.value=value;input.checked=select.value===value;text.textContent=labels[index];label.append(input,text);group.append(label);input.addEventListener('change',()=>{if(!input.checked)return;select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}))})});
    select.addEventListener('change', () => {
      for (const input of $$<HTMLInputElement>('input', group)) input.checked = input.value === select.value;
    });
    control?.replaceWith(fieldset);fieldset.append(legend,select,group);
  }
  makeSetupRadioChips('photoCountSelect','setupPhotoCount','Layout',['1','2','4','grid'],['Single','Duo','Strip','Grid']);
  makeSetupRadioChips('shotIntervalSelect','setupShotInterval','Time between shots',['1','2','3'],['1s','2s','3s']);
  $('#studioLayout legend').insertAdjacentHTML('beforeend','<small id="layoutCount"></small>');
  homeSettings.append($('#timingControls'));
  const studioStatus=$('.camera-under .status');
  shutter.innerHTML='<span class="start-button-label">Start</span>';$('.camera-under').remove();
  const cameraStartSlot=$<HTMLElement>('#cameraStartSlot'),startSummary=document.createElement('p');
  startSummary.className='capture-summary';startSummary.id='captureSummary';startSummary.textContent='4 photos \u00b7 3s countdown \u00b7 2s apart \u00b7 or press Space';
  const cancelSessionButton=document.createElement('button');cancelSessionButton.type='button';cancelSessionButton.className='cancel-session-btn';cancelSessionButton.id='cancelSession';cancelSessionButton.hidden=true;cancelSessionButton.textContent='Cancel session';
  const cameraFeedback = document.createElement('div');
  cameraFeedback.className = 'studio-camera-feedback';
  cameraFeedback.append(startSummary, studioStatus, cancelSessionButton);
  cameraStartSlot.append(shutter, cameraFeedback);
  const studioProgress = document.createElement('section');
  studioProgress.className = 'studio-progress';
  studioProgress.setAttribute('aria-label', 'Photo strip preview');
  studioProgress.innerHTML = `
    <div class="progress-row">
      <span class="progress-text" id="progressText" aria-live="polite" aria-atomic="true">Photo 1 of 4</span>
      <span class="shot-progress-dots" id="shotProgressDots" aria-hidden="true"></span>
    </div>
    <div class="studio-strip" id="shotDots" aria-label="Live photo strip preview">
      <canvas id="studioStripCanvas" aria-hidden="true"></canvas>
      <div id="studioSlotButtons"></div>
    </div>`;
  homeSettings.classList.add('setup-settings-card');
  const timingGroup = $('#timingControls', homeSettings);
  const setupTemplateGroup = $('#setupFrameChoices', homeSettings);
  const setupMoodGroup = $('#setupMoodChoices', homeSettings);
  const studioTemplates = createChoiceGroup(setupTemplateGroup, TEMPLATES, 'studio-template', selectTemplate);
  const studioMoods = createChoiceGroup(setupMoodGroup, MOODS, 'studio-mood', selectMood);
  for (const [trigger, picker, choices] of [
    [$('#studioTemplatesToggle'), $('#studioTemplatePicker'), studioTemplates],
    [$('#studioMoodsToggle'), $('#studioMoodPicker'), studioMoods],
  ] as const) {
    picker.addEventListener('toggle', () => {
      if (picker.matches(':popover-open')) picker.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    });
    for (const button of choices.values()) {
      button.addEventListener('click', () => { picker.hidePopover(); trigger.focus(); });
    }
  }
  const personalizeTemplates = createChoiceGroup($('#themes'), TEMPLATES, 'personalize-tile', selectTemplate);
  const personalizeMoods = createChoiceGroup($('#filters'), MOODS, 'personalize-tile', selectMood);
  $('#cameraScreen').append(studioProgress);$('.app-shell').classList.add('setup-layout');
  const trustLine=document.createElement('p');trustLine.className='studio-trust-line';trustLine.innerHTML='Photos stay in your browser unless you choose to download or share them. <a href="#privacyPolicyDialog" id="studioPrivacyLink" aria-haspopup="dialog">Privacy</a>';$('.footer').replaceChildren(trustLine);
  const cameraShell=$('.camera-shell'),cameraView=$<HTMLElement>('#cameraView');
  const cropGuide = document.createElement('div');
  cropGuide.className = 'studio-crop-guide';
  cropGuide.setAttribute('aria-hidden', 'true');
  cropGuide.innerHTML = '<span></span>';
  cameraView.append(cropGuide);
  const cropWindow = $('span', cropGuide);
  function updateCropGuide(): void {
    const { clientWidth, clientHeight } = cameraView;
    const { videoWidth, videoHeight } = video;
    if (!clientWidth || !clientHeight || !video.srcObject || !videoWidth || !videoHeight) {
      cropGuide.hidden = true;
      return;
    }
    const scale = Math.min(clientWidth / videoWidth, clientHeight / videoHeight);
    const width = videoWidth * scale, height = videoHeight * scale;
    const ratio = sessionTemplate().layout.photoRatio;
    cropGuide.style.width = width + 'px';
    cropGuide.style.height = height + 'px';
    cropWindow.style.width = Math.min(width, height * ratio) + 'px';
    cropWindow.style.height = Math.min(height, width / ratio) + 'px';
    cropGuide.hidden = false;
  }
  new ResizeObserver(updateCropGuide).observe(cameraView);
  video.addEventListener('resize', updateCropGuide);
  video.addEventListener('loadedmetadata', updateCropGuide);
  const cameraControlToolbar = $<HTMLDivElement>('.camera-overlay-controls', cameraView);
  cameraControlToolbar.classList.add('camera-control-toolbar');
  cameraControlToolbar.setAttribute('role', 'group');
  cameraView.after(cameraControlToolbar);
  
  const countdownChoices=$$<HTMLInputElement>('input[name="studioCountdown"]',homeSettings);
  function updateSessionSummary():void{$('#layoutCount').textContent=photoCount===1?'1 photo':photoCount+' photos';$('#captureSummary').textContent=photoCount+(photoCount===1?' photo':' photos')+' \u00b7 '+(countdownSeconds?countdownSeconds+'s countdown':'off countdown')+' \u00b7 '+shotInterval+'s apart \u00b7 or press Space';$('#shotCountLabel').textContent=photoCount+(photoCount===1?' shot':' shots')+' \u00b7 '+(countdownSeconds?countdownSeconds+'s':'off')}
  function setCountdown(seconds:string):void{countdownSeconds=Number(seconds);countdownChoices.forEach(input=>{input.checked=Number(input.value)===countdownSeconds});updateSessionSummary()}
  countdownChoices.forEach(input=>input.addEventListener('change',()=>{if(input.checked)setCountdown(input.value)}));
  const photoCountSelect=$<HTMLSelectElement>('#photoCountSelect'),shotIntervalSelect=$<HTMLSelectElement>('#shotIntervalSelect'),flashToggle=$<HTMLButtonElement>('#flashToggle');
  cancelSessionButton.addEventListener('click',()=>{if(!activeSession)return;cancelSessionButton.disabled=true;cancelSessionButton.textContent='Canceling...';activeSession.abort()});
  photoCountSelect.addEventListener('change',()=>{photoCount=photoCountSelect.value==='grid'?4:Number(photoCountSelect.value);updateSessionSummary();updateSetupTemplateTiles();updateProgress(0)});
  shotIntervalSelect.addEventListener('change',()=>{shotInterval=Number(shotIntervalSelect.value);updateSessionSummary()});
  const cameraControlLabels: Record<string, string> = {
    flashToggle: 'Flash',
    guideToggle: 'Guide',
    shotSoundToggle: 'Sound',
    switchCamera: 'Flip',
  };
  function setControlIcon(button:HTMLButtonElement,markup:string,label:string):void{
    const text = document.createElement('span');
    text.textContent = cameraControlLabels[button.id];
    text.setAttribute('aria-hidden', 'true');
    button.innerHTML = markup;
    button.append(text);
    button.setAttribute('aria-label', label);
    button.title = label;
  }
  const flashIconOn='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m13 2-9 12h7l-1 8 10-13h-7l1-7Z"/></svg>',flashIconOff='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m13 2-9 12h7l-1 8 10-13h-7l1-7Z"/><path d="m4 4 16 16"/></svg>';
  function updateFlashControl():void{flashToggle.setAttribute('aria-pressed',String(flashEnabled));setControlIcon(flashToggle,flashEnabled?flashIconOn:flashIconOff,flashEnabled?'Flash on':'Flash off')}
  flashToggle.addEventListener('click',()=>{flashEnabled=!flashEnabled;updateFlashControl();cameraView.classList.toggle('flash-enabled',flashEnabled);cameraShell.classList.toggle('flash-enabled',flashEnabled)});
  const guideToggle=$<HTMLButtonElement>('#guideToggle'),shotSoundToggle=$<HTMLButtonElement>('#shotSoundToggle');
  const guideIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>';
  guideToggle.addEventListener('click',()=>{guideEnabled=!guideEnabled;guideToggle.setAttribute('aria-pressed',String(guideEnabled));setControlIcon(guideToggle,guideIcon,guideEnabled?'Hide framing guide':'Show framing guide');cameraView.classList.toggle('show-guide',guideEnabled)});setControlIcon(guideToggle,guideIcon,'Show framing guide');
  const soundIconOn='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5ZM15 9.5a4 4 0 0 1 0 5m3-8a8 8 0 0 1 0 11"/></svg>',soundIconOff='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5ZM16 9l5 6m0-6-5 6"/></svg>';
  shotSoundToggle.addEventListener('click',()=>{soundEnabled=!soundEnabled;shotSoundToggle.setAttribute('aria-pressed',String(soundEnabled));setControlIcon(shotSoundToggle,soundEnabled?soundIconOn:soundIconOff,soundEnabled?'Sound on':'Sound off')});setControlIcon(shotSoundToggle,soundIconOff,'Sound off');
  const settingsButton = $('#settingsFocus');
  const settingsLabel = document.createElement('span');
  settingsLabel.textContent = 'Settings';
  settingsButton.append(settingsLabel);
  settingsButton.setAttribute('aria-label', 'Session settings');
  settingsButton.setAttribute('aria-controls', homeSettings.id);
  const compactSettings = matchMedia('(max-width: 1100px)');
  function syncSettingsButton(): void {
    if (compactSettings.matches) {
      settingsButton.setAttribute('aria-expanded', String(homeSettings.classList.contains('is-expanded')));
    } else {
      settingsButton.removeAttribute('aria-expanded');
    }
  }
  compactSettings.addEventListener('change', syncSettingsButton);
  syncSettingsButton();
  settingsButton.addEventListener('click', () => {
    if (compactSettings.matches) {
      const expanded = homeSettings.classList.toggle('is-expanded');
      syncSettingsButton();
      if (!expanded) return;
    }
    const firstEnabledSetting = $$<HTMLInputElement>('input[name="studioCountdown"]:checked:not(:disabled)', timingGroup)[0];
    firstEnabledSetting?.focus({ preventScroll: true });
    homeSettings.scrollIntoView({ block: 'nearest' });
  });
  setCountdown(String(countdownSeconds));updateFlashControl();cameraView.classList.toggle('flash-enabled',flashEnabled);cameraShell.classList.toggle('flash-enabled',flashEnabled);
  const finePointer=window.matchMedia('(hover:hover) and (pointer:fine)');cameraShell.addEventListener('pointermove',event=>{if(!finePointer.matches)return;const rect=cameraShell.getBoundingClientRect(),x=(event.clientX-rect.left)/rect.width-.5,y=(event.clientY-rect.top)/rect.height-.5;cameraShell.style.setProperty('--tilt-x',(x*2.2)+'deg');cameraShell.style.setProperty('--tilt-y',(-y*2.2)+'deg')});cameraShell.addEventListener('pointerleave',()=>{cameraShell.style.setProperty('--tilt-x','0deg');cameraShell.style.setProperty('--tilt-y','0deg')});
  // Keep session layout separate from the reusable template definitions.
  const ratioInputs = $$<HTMLInputElement>('[name=studioRatio]');
  const studioDate = $<HTMLInputElement>('#studioDate');
  const customPaper = $<HTMLInputElement>('#customPaper');
  let cameraRatio = 4 / 3;
  video.addEventListener('resize', () => {
    if (!video.videoHeight) return;
    cameraRatio = video.videoWidth / video.videoHeight;
    if (ratioInputs[4].checked) syncPrintOptions();
  });
  for (const input of ratioInputs) input.addEventListener('change', syncPrintOptions);
  function sessionTemplate(): PrintTemplate {
    const { template, paper } = preferences;
    const photoRatio = [template.layout.photoRatio, 1, 4/3, 9/16, cameraRatio][ratioInputs.findIndex(input => input.checked)];
    const layout = { ...template.layout, photoRatio, grid: photoCountSelect.value === 'grid' };
    if (!paper) return { ...template, layout };
    const [r,g,b] = [1,3,5].map(start => parseInt(paper.slice(start,start+2),16));
    const ink = r*.299 + g*.587 + b*.114 > 145 ? '#202020' : '#ffffff';
    return { ...template, layout, paper, ink, border: ink, accent: ink };
  }

  const palette = ['#ffffff','#202020','#ffdf52','#ffb4ce','#c8baff','#a3dafa','#a5e4c5'];
  const swatches = palette.map((color,index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.style.background = color;
    button.setAttribute('aria-label', ['White','Black','Yellow','Pink','Lavender','Blue','Mint'][index]+' frame');
    button.onclick = () => { preferences.paper = color; updatePrintOptions(); };
    $('.custom-paper').before(button);
    return button;
  });
  customPaper.oninput = () => { preferences.paper = customPaper.value; updatePrintOptions(); };
  studioDate.onchange = () => { preferences.date = studioDate.checked; updatePrintOptions(); };

  const samples = MOODS.map(mood => {
    const button = document.createElement('button');
    button.type = 'button';
    const image = new Image();
    image.src = sampleSelfie;
    image.alt = '';
    image.style.filter = mood.filter;
    button.append(image, mood.name);
    button.onclick = () => selectMood(mood);
    $('#filterSamples').append(button);
    return button;
  });
  let firstSample = 0;
  function showSamples(start: number): void {
    firstSample = (start + samples.length) % samples.length;
    for (let i=0; i<samples.length; i++) {
      const button = samples[(firstSample+i)%samples.length];
      button.hidden = i >= 4;
      button.style.order = String(i);
    }
  }
  showSamples(0);
  $('#prevMood').onclick = () => showSamples(firstSample-4);
  $('#nextMood').onclick = () => showSamples(firstSample+4);
  $('#resetStudio').onclick = () => {
    preferences = { ...preferences, template: TEMPLATES[0], mood:'original', paper: undefined, date:false };
    ratioInputs[0].checked = true;
    setCountdown('3');
    shotIntervalSelect.value = '2';
    photoCountSelect.value = '4';
    for (const select of [shotIntervalSelect, photoCountSelect]) select.dispatchEvent(new Event('change'));
    showSamples(0);
    updatePrintOptions();
  };

  function updateLiveFilter(): void {
    video.style.setProperty('--live-filter', getFilterCss(preferences.mood));
  }

  function printText(): PrintText {
    const { template, compactCaption, caption, date, photoLabel, headerText } = preferences;
    return {
      caption: (template.compactFooter ? compactCaption : caption).slice(0, CAPTION_LIMIT).trim(),
      date: date ? localPrintDate(capturedAt) : '',
      label: template.photoLabel ? (photoLabel ?? template.photoLabel.text).slice(0, PHOTO_LABEL_LIMIT).trim() : '',
      header: template.header ? (headerText ?? template.header.text).slice(0, HEADER_LIMIT).trim() : '',
    };
  }

  function syncPrintOptions(): void {
    const { template, mood, date } = preferences;
    const caption = template.compactFooter ? preferences.compactCaption : preferences.caption;
    setChecked(studioTemplates, template.id);
    setChecked(personalizeTemplates, template.id);
    setChecked(studioMoods, mood);
    setChecked(personalizeMoods, mood);
    if (captionInput.value !== caption) captionInput.value = caption;
    $('#photoLabelSetting').hidden = !template.photoLabel;
    photoLabelInput.value = template.photoLabel ? preferences.photoLabel ?? template.photoLabel.text : '';
    $('#headerSetting').hidden = !template.header;
    headerInput.value = template.header ? preferences.headerText ?? template.header.text : '';
    $('#studioTemplateValue').textContent = template.name;
    $('#studioMoodValue').textContent = MOODS.find(option => option.id === mood)?.name ?? 'Original';
    showDateInput.checked = studioDate.checked = date;
    const selected = MOODS.findIndex(option => option.id === mood);
    samples.forEach((button,i) => button.setAttribute('aria-pressed',String(i===selected)));
    if (samples[selected].hidden) showSamples(Math.min(selected, samples.length-4));
    customPaper.value = preferences.paper ?? template.paper;
    const swatchColor = customPaper.value === '#fffefa' ? '#ffffff' : customPaper.value;
    swatches.forEach((button,i) => button.setAttribute('aria-pressed',String(palette[i]===swatchColor)));
    $('.custom-paper').classList.toggle('selected',!!preferences.paper && !palette.includes(customPaper.value));
    $('#datePreview').textContent = date ? localPrintDate(capturedAt) : '';
    cameraView.dataset.frame = template.frame === 'modern' ? 'minimal' : template.frame;
    cameraView.dataset.mood = mood;
    photoChoices.style.setProperty('--preview-filter', getFilterCss(mood));
    photoChoices.style.setProperty('--retake-ratio', String(sessionTemplate().layout.photoRatio));
    updateCropGuide();
    if (!$('#cameraScreen').hidden) paintLiveStrip();
    updateLiveFilter();
  }

  function updatePrintOptions(): void {
    syncPrintOptions();
    storePrintPreferences();
    if (!personalizeScreen.hidden) queuePreview();
  }

  function selectTemplate(template: PrintTemplate): void {
    preferences.template = template;
    preferences.paper = undefined;
    updatePrintOptions();
    announcePrint(template.name + ' template selected.');
  }

  function selectMood(mood: typeof MOODS[number]): void {
    preferences.mood = mood.id;
    updatePrintOptions();
    announcePrint(mood.name + ' mood selected.');
  }
  function setStatus(text:string):void{studioStatus.textContent=text}
  function toast(text:string):void{const t=$('#toast');t.textContent=text;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2600)}
  let cameraAttempt = 0;
  let pendingCamera: AbortController | null = null;
  let cameraOpening = false;
  const CAMERA_PREVIEW_TIMEOUT = 8000;

  function stopCamera(): void {
    pendingCamera?.abort();
    pendingCamera = null;
    video.pause();
    stopCameraStream(stream);
    stream = null;
    video.srcObject = null;
    cropGuide.hidden = true;
  }

  async function prepareCamera(options: {
    direction?: CameraFacing;
    requireFacing?: boolean;
    signal?: AbortSignal;
    onAccessGranted?: () => void;
  } = {}): Promise<void> {
    stopCamera();
    $('#cameraStatus').textContent = 'CONNECTING';
    const attempt = new AbortController();
    pendingCamera = attempt;
    const direction = options.direction ?? facing;
    const signal = attempt.signal;
    const cancel = () => attempt.abort(options.signal?.reason);
    if (options.signal?.aborted) cancel();
    else options.signal?.addEventListener('abort', cancel, { once: true });
    let timeout: ReturnType<typeof setTimeout>;
    const setDeadline = (ms: number) => {
      clearTimeout(timeout);
      timeout = setTimeout(() => attempt.abort(new Error('Camera setup timed out')), ms);
    };
    const cancelled = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    const open = async () => {
      signal.throwIfAborted();
      setDeadline(options.onAccessGranted ? 20000 : CAMERA_PREVIEW_TIMEOUT);
      const cameraStream = await requestCameraStream(direction, options.requireFacing);
      if (signal.aborted) {
        stopCameraStream(cameraStream);
        throw signal.reason;
      }
      stream = cameraStream;
      setDeadline(CAMERA_PREVIEW_TIMEOUT);
      options.onAccessGranted?.();
      const actual = stream.getVideoTracks()[0]?.getSettings().facingMode;
      const cameraFacing = actual === 'user' || actual === 'environment' ? actual : direction;
      if (options.requireFacing && cameraFacing !== direction) {
        throw new DOMException('The requested camera is unavailable.', 'NotFoundError');
      }
      await playCameraStream(video, cameraStream, cameraFacing, signal);
      signal.throwIfAborted();
      facing = cameraFacing;
      updateSwitchCameraLabel();
      fallback.classList.add('hidden');
      $('#cameraStatus').textContent = 'LIVE';
      updateLiveFilter();
    };
    try {
      await Promise.race([open(), cancelled]);
    } catch (error) {
      if (pendingCamera === attempt) {
        stopCamera();
        video.classList.add('hidden');
        fallback.classList.remove('hidden');
        $('#cameraStatus').textContent = 'CAMERA UNAVAILABLE';
      }
      throw error;
    } finally {
      clearTimeout(timeout!);
      options.signal?.removeEventListener('abort', cancel);
      if (pendingCamera === attempt) pendingCamera = null;
    }
  }
  const switchCamera=$<HTMLButtonElement>('#switchCamera');
  const frontCameraIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="3"/><circle cx="12" cy="10" r="2.4"/><path d="M7.5 18c.8-2.3 2.3-3.5 4.5-3.5s3.7 1.2 4.5 3.5"/></svg>',rearCameraIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="3"/><circle cx="12" cy="12.5" r="4"/><circle cx="12" cy="12.5" r="1.5"/><path d="M7 5V3h4v2"/></svg>';
  function updateSwitchCameraLabel():void{const next=facing==='user'?'rear':'front';setControlIcon(switchCamera,facing==='user'?frontCameraIcon:rearCameraIcon,'Switch to '+next+' camera')}
  const cameraRecovery = $('#cameraRecovery');
  const retryStudioCamera = $<HTMLButtonElement>('#retryStudioCamera');

  function showStudioCameraError(error: unknown): void {
    $('#cameraRecoveryMessage').textContent = cameraErrorMessage(error);
    cameraRecovery.hidden = false;
    retryStudioCamera.focus({ preventScroll: true });
  }

  async function restartStudioCamera(direction?: CameraFacing): Promise<void> {
    if (busy || cameraOpening) return;
    const attempt = ++cameraAttempt;
    const previousDirection = facing;
    cameraOpening = true;
    cameraRecovery.hidden = true;
    switchCamera.disabled = true;
    shutter.disabled = true;
    stopLightingCheck();
    setStatus(direction ? 'Switching cameras…' : 'Starting your camera…');
    try {
      await prepareCamera({ direction, requireFacing: Boolean(direction) });
      if (attempt !== cameraAttempt) return;
      if (direction) toast(facing === 'user' ? 'Front camera' : 'Rear camera');
    } catch (error) {
      if (attempt !== cameraAttempt) return;
      if (direction) {
        try {
          await prepareCamera({ direction: previousDirection });
          if (attempt !== cameraAttempt) return;
          toast('Could not switch cameras. Your previous camera is ready.');
        } catch (recoveryError) {
          if (attempt === cameraAttempt) showStudioCameraError(recoveryError);
        }
      } else {
        showStudioCameraError(error);
      }
    } finally {
      if (attempt === cameraAttempt) {
        cameraOpening = false;
        switchCamera.disabled = false;
        shutter.disabled = !stream;
        setStatus('');
        if (stream) {
          startLightingCheck();
          startPoseCoach();
          (direction ? switchCamera : shutter).focus({ preventScroll: true });
        }
      }
    }
  }
  updateSwitchCameraLabel();
  switchCamera.addEventListener('click', () => { void restartStudioCamera(facing === 'user' ? 'environment' : 'user'); });
  retryStudioCamera.addEventListener('click', () => { void restartStudioCamera(); });
const shotPoses=['Smile naturally','Look just above the lens','Try a peace sign','Silly face!'];let poseCoachTimer:ReturnType<typeof setTimeout>|null=null;function stopPoseCoach():void{if(poseCoachTimer)clearTimeout(poseCoachTimer);poseCoachTimer=null;$('#poseTip').classList.remove('is-visible')}function showPoseSuggestion(text:string):void{const tip=$('#poseTip');$('#poseTipText').textContent=text;tip.classList.remove('is-visible');void tip.offsetWidth;tip.classList.add('is-visible');if(poseCoachTimer)clearTimeout(poseCoachTimer);poseCoachTimer=setTimeout(()=>tip.classList.remove('is-visible'),3800)}function startPoseCoach():void{showPoseSuggestion(shotPoses[0])}
  function sound(freq=880,duration=.09):void{if(!soundEnabled)return;try{audioContext=audioContext||new(window.AudioContext||window.webkitAudioContext)();const o=audioContext.createOscillator(),g=audioContext.createGain();o.connect(g);g.connect(audioContext.destination);o.frequency.value=freq;o.type='sine';g.gain.setValueAtTime(.035,audioContext.currentTime);g.gain.exponentialRampToValueAtTime(.001,audioContext.currentTime+duration);o.start();o.stop(audioContext.currentTime+duration)}catch(error){console.warn('Audio feedback is unavailable:',error)}}
  function playShutterSound():void{if(!soundEnabled)return;try{audioContext=audioContext||new(window.AudioContext||window.webkitAudioContext)();if(audioContext.state==='suspended')void audioContext.resume();const now=audioContext.currentTime,oscillator=audioContext.createOscillator(),toneGain=audioContext.createGain(),noiseBuffer=audioContext.createBuffer(1,Math.ceil(audioContext.sampleRate*.065),audioContext.sampleRate),noiseData=noiseBuffer.getChannelData(0);for(let i=0;i<noiseData.length;i++)noiseData[i]=(Math.random()*2-1)*(1-i/noiseData.length);const noise=audioContext.createBufferSource(),filter=audioContext.createBiquadFilter(),noiseGain=audioContext.createGain();noise.buffer=noiseBuffer;filter.type='lowpass';filter.frequency.setValueAtTime(2600,now);noise.connect(filter);filter.connect(noiseGain);noiseGain.connect(audioContext.destination);noiseGain.gain.setValueAtTime(.0001,now);noiseGain.gain.exponentialRampToValueAtTime(.075,now+.004);noiseGain.gain.exponentialRampToValueAtTime(.0001,now+.065);oscillator.type='triangle';oscillator.frequency.setValueAtTime(1350,now);oscillator.frequency.exponentialRampToValueAtTime(360,now+.055);oscillator.connect(toneGain);toneGain.connect(audioContext.destination);toneGain.gain.setValueAtTime(.0001,now);toneGain.gain.exponentialRampToValueAtTime(.04,now+.003);toneGain.gain.exponentialRampToValueAtTime(.0001,now+.06);noise.start(now);noise.stop(now+.07);oscillator.start(now);oscillator.stop(now+.065)}catch(error){console.warn('Shutter sound is unavailable:',error)}}
  function wait(ms:number):Promise<void>{
    const skipPrintDelay=document.body.classList.contains('is-printing')&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return new Promise(resolve=>setTimeout(resolve,skipPrintDelay?0:ms));
  }
  function waitForSession(ms:number,signal:AbortSignal):Promise<void>{return new Promise((resolve,reject)=>{if(signal.aborted){reject(new DOMException('Session canceled.','AbortError'));return}const finish=()=>{signal.removeEventListener('abort',cancel);resolve()},timer=setTimeout(finish,ms),cancel=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);reject(new DOMException('Session canceled.','AbortError'))};signal.addEventListener('abort',cancel,{once:true})})}
  function runPrintFeed(buildId: number):Promise<void>{
    const paper=$('.print-paper'),reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(reducedMotion){paper.style.transform='none';paper.style.opacity='1';return Promise.resolve()}
    const start=performance.now(),duration=650;
    return new Promise<void>(resolve=>{
      const frame:FrameRequestCallback=now=>{
        if (buildId !== resultBuildId) { resolve(); return; }
        const progress=Math.min(1,(now-start)/duration),eased=1-Math.pow(1-progress,3);
        paper.style.transform='translateY('+((-100+100*eased).toFixed(2))+'%)';
        paper.style.opacity=String(eased);
        if(progress<1)requestAnimationFrame(frame);else resolve();
      };
      requestAnimationFrame(frame);
    });
  }
  function showCountdownTick(seconds: number, cue: 'start' | 'between-shots'): void {
    countdown.textContent = String(seconds);
    countdownOverlay.classList.remove('show');
    void countdownOverlay.offsetWidth;
    countdownOverlay.classList.add('show');
    if (cue === 'between-shots') return;
    cameraView.classList.remove('countdown-shake');
    void cameraView.offsetWidth;
    cameraView.classList.add('countdown-shake');
    setTimeout(() => cameraView.classList.remove('countdown-shake'), 420);
    sound(640, .11);
  }
  function fireFlash(){if(!flashEnabled)return;const flash=$('#flash');flash.classList.remove('fire');void flash.offsetWidth;flash.classList.add('fire')}
  const photoThumbnailCache = new Map<string, HTMLCanvasElement>();
  const studioCanvas = $<HTMLCanvasElement>('#studioStripCanvas');
  const studioSlotButtons = $('#studioSlotButtons');
  let liveStripKey = '';
  let liveStripPhotos: string[] = [];
  let liveProgressIndex = 0;

  function paintLiveStrip(): void {
    const template = sessionTemplate(), { mood } = preferences;
    const text = printText();
    const current = liveProgressIndex < photoCount ? liveProgressIndex : -1;
    const sources = Array.from({ length: photoCount }, (_, index) => photos[index] ?? '');
    const key = JSON.stringify([template, mood, text, sources, current, busy]);
    if (key === liveStripKey) return;
    liveStripKey = key;
    const ready = loadPrintFonts(template);
    if (ready) {
      void ready.then(() => {
        if (liveStripKey !== key) return;
        liveStripKey = '';
        if (!$('#cameraScreen').hidden) paintLiveStrip();
      });
      return;
    }
    const boxes = paintStrip(studioCanvas, template, sources.map(src => photoThumbnailCache.get(src) ?? null), getFilterCss(mood), text, 320);
    const w = studioCanvas.width, h = studioCanvas.height;
    $('#shotDots').style.setProperty('--strip-ratio', String(w / h));
    const existing = [...studioSlotButtons.children];
    const buttons = boxes.map((box, index) => {
      const source = sources[index];
      const active = index === current;
      const thumb = (existing[index] as HTMLButtonElement | undefined) ?? document.createElement('button');
      thumb.type = 'button';
      thumb.className = 'studio-slot' + (active ? ' is-current' : '') + (source && !liveStripPhotos.includes(source) ? ' is-new' : '');
      thumb.disabled = !source || busy;
      thumb.setAttribute('aria-label', source ? 'Enlarge photo ' + (index + 1) : 'Photo ' + (index + 1) + (active ? ', current' : ', waiting'));
      if (source) thumb.setAttribute('aria-haspopup', 'dialog');
      else thumb.removeAttribute('aria-haspopup');
      thumb.textContent = source ? '' : String(index + 1).padStart(2, '0');
      thumb.style.cssText = `left:${box.x / w * 100}%;top:${box.y / h * 100}%;width:${box.w / w * 100}%;height:${box.h / h * 100}%;border-radius:${w * template.layout.slotCorner / box.w * 100}% / ${w * template.layout.slotCorner / box.h * 100}%;--slot-ink:${template.ink}`;
      thumb.onclick = () => { if (source) openPhotoZoom(source, index, thumb); };
      return thumb;
    });
    // Preserve focus when a captured slot is repainted.
    for (const child of existing.slice(buttons.length)) child.remove();
    for (const button of buttons) if (!button.parentElement) studioSlotButtons.append(button);
    liveStripPhotos = sources;
  }
  const photoZoom=$<HTMLDivElement>('#photoZoom'),photoZoomImage=$<HTMLImageElement>('#photoZoomImage'),retakeZoomPhoto=$<HTMLButtonElement>('#retakeZoomPhoto');
  let zoomedPhotoIndex=-1,photoZoomReturnFocus:HTMLElement|null=null;
  function closePhotoZoom(restoreFocus=true):void{if(photoZoom.hidden)return;photoZoom.hidden=true;zoomedPhotoIndex=-1;if(restoreFocus)photoZoomReturnFocus?.focus({preventScroll:true});photoZoomReturnFocus=null}
  function openPhotoZoom(src:string,index:number,trigger:HTMLElement):void{if(busy)return;zoomedPhotoIndex=index;photoZoomReturnFocus=trigger;photoZoomImage.src=src;photoZoomImage.alt='Enlarged preview of photo '+(index+1);photoZoom.hidden=false;$('#closePhotoZoom').focus()}
  $('#closePhotoZoom').addEventListener('click',()=>closePhotoZoom());
  retakeZoomPhoto.addEventListener('click',()=>{const index=zoomedPhotoIndex;closePhotoZoom(false);if(index>=0){setCurrentStep('shoot');void session(index)}});
  photoZoom.addEventListener('click',event=>{if(event.target===photoZoom)closePhotoZoom()});
  photoZoom.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closePhotoZoom();return}if(event.key!=='Tab')return;const controls=Array.from(photoZoom.querySelectorAll<HTMLButtonElement>('button:not([disabled])')),first=controls[0],last=controls[controls.length-1];if(!first||!last)return;if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}});
  function updateProgress(n:number, retakeIndex?:number):void{
    const currentIndex=retakeIndex ?? (n<photoCount?n:-1);
    $('#progressText').textContent=currentIndex>=0?'Photo '+(currentIndex+1)+' of '+photoCount:'All '+n+' photos captured';
    const progressDots=$('#shotProgressDots');
    progressDots.replaceChildren(...Array.from({length:photoCount},(_,index)=>{
      const dot=document.createElement('i');
      dot.className='shot-progress-dot'+(Boolean(photos[index])?' is-filled':'')+(index===currentIndex?' is-current':'');
      return dot;
    }));
    liveProgressIndex = currentIndex < 0 ? photoCount : currentIndex;
    if (!$('#cameraScreen').hidden) paintLiveStrip();
  }
  function requireCanvasContext(canvas:HTMLCanvasElement):CanvasRenderingContext2D{const context=canvas.getContext('2d');if(!context)throw new Error('A 2D canvas context is not available.');return context}
  async function capture():Promise<string>{
    const videoWidth=video.videoWidth||800,videoHeight=video.videoHeight||1000;
    const sourceWidth=videoWidth,sourceHeight=videoHeight,scale=Math.min(1,1200/Math.max(sourceWidth,sourceHeight)),width=Math.max(1,Math.round(sourceWidth*scale)),height=Math.max(1,Math.round(sourceHeight*scale)),canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;const context=requireCanvasContext(canvas);
    if(video.videoWidth){if(facing==='user'){context.translate(width,0);context.scale(-1,1)}context.drawImage(video,0,0,width,height)}else{const background=context.createLinearGradient(0,0,width,height);background.addColorStop(0,'#ead8ce');background.addColorStop(.56,'#f5e6dc');background.addColorStop(1,'#cad8cf');context.fillStyle=background;context.fillRect(0,0,width,height);context.fillStyle='#f3eee5';context.beginPath();context.ellipse(width*.5,height*.85,width*.34,height*.35,0,0,Math.PI*2);context.fill();context.fillStyle='#d5a087';context.beginPath();context.ellipse(width*.5,height*.39,width*.18,height*.2,0,0,Math.PI*2);context.fill();context.fillStyle='#44352f';context.beginPath();context.ellipse(width*.5,height*.3,width*.2,height*.14,Math.PI,0,Math.PI);context.fill();context.fillStyle='#f4f0e7';context.fillRect(width*.42,height*.57,width*.16,height*.16)}
    const thumbnail=document.createElement('canvas');const thumbScale=Math.min(1,400/Math.max(width,height));thumbnail.width=Math.round(width*thumbScale);thumbnail.height=Math.round(height*thumbScale);const thumbnailContext=requireCanvasContext(thumbnail);thumbnailContext.drawImage(canvas,0,0,thumbnail.width,thumbnail.height);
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
    stripImage.hidden=true;paper.style.transform='translateY(-100%)';paper.style.opacity='0';
    title.textContent='Developing your strip…';subtitle.textContent='';
    theater.classList.remove('feeding','printed','released','print-complete','has-error');theater.classList.add('is-building');
    $('#printErrorActions').hidden=true;
    theater.hidden=false;theater.classList.add('open','processing');theater.setAttribute('aria-hidden','false');
    $('.print-header', theater).append(stepper);
    setScreenVisibility('booth', false);
    theater.scrollTop = 0;
    document.body.classList.add('is-printing');
    printStatus.textContent='Preparing your photos…';
    setCurrentStep('done');
    title.focus({ preventScroll: true });
    const failBuild=(error:unknown):void=>{
      if(buildId!==resultBuildId||theater.classList.contains('has-error'))return;
      console.error('[booth error] Preparing your keepsake failed',error);
      if(resultDeadline)clearTimeout(resultDeadline);resultDeadline=null;
      resultBuildId++;
      theater.classList.remove('is-building','feeding','processing','printed','released','print-complete');theater.classList.add('has-error');
      stripImage.hidden=true;stripImage.removeAttribute('src');revokeResultUrl();invalidateStripOutput();
      title.textContent="We couldn't finish your strip.";
      subtitle.textContent='Your photos are safe. Try again or retake the last photo.';
      printStatus.textContent='';$('#printErrorActions').hidden=false;
      $('#retryPrint').focus({ preventScroll: true });
    };
    stripImage.onerror=()=>failBuild(new Error('The result preview image failed to load.'));
    const deadlineTask=new Promise<never>((_,reject)=>{resultDeadline=setTimeout(()=>{const error=new Error('Preparing your keepsake timed out after 8000ms.');failBuild(error);reject(error)},8000)});
    const buildTask=(async()=>{
      const blob=await canvasBlob();
      if(buildId!==resultBuildId)return;
      if(!blob)throw new Error('The final strip could not be encoded.');
      stripImage.alt=describePrint(printSnapshot());
      stripObjectUrl=URL.createObjectURL(blob);
      stripImage.src=stripObjectUrl;
      try{await withTimeout(stripImage.decode(),2500,'Result image decode')}catch(error){throw new Error('The result image could not be decoded: '+String(error))}
      if(buildId!==resultBuildId)return;
      stripImage.hidden=false;
      theater.classList.remove('processing');
      theater.classList.add('feeding');
      printStatus.textContent = 'Printing your strip…';
      await runPrintFeed(buildId);
      if (buildId !== resultBuildId) return;
      title.textContent = 'Your keepsake is ready.';
      subtitle.textContent = 'Fresh from the booth.';
      theater.classList.remove('is-building', 'feeding');
      theater.classList.add('printed', 'released', 'print-complete');
      printStatus.textContent = 'Your photo strip is ready';
      setStatus('');
    })();
    try{await Promise.race([buildTask,deadlineTask]);if(buildId===resultBuildId){if(resultDeadline)clearTimeout(resultDeadline);resultDeadline=null}}
    catch(error){failBuild(error)}
  }
  function setCaptureControls(disabled: boolean): void {
    const controls = [...homeSettings.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input,select,button'),
      flashToggle, guideToggle, shotSoundToggle, switchCamera];

    controls.forEach(control => { control.disabled = disabled; });
  }

  // Keep countdown, capture, retakes, and the print handoff on one flow.
  async function session(retakeIndex?:number, returnToPersonalize = false):Promise<void>{
    if (busy || cameraOpening) return;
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
    let openingSessionCamera = false;
    busy=true;activeSession=new AbortController();const sessionSignal=activeSession.signal;setStartState(retaking?'Retaking...':'Starting...',retaking?'Retaking a photo':'Photo session starting');
    cancelSessionButton.hidden=false;cancelSessionButton.disabled=false;cancelSessionButton.textContent='Cancel session';
    setCaptureControls(true);
    if(!retaking){clearCapturedPhotos();invalidateStripOutput()}
    shutter.disabled=true;updateProgress(retaking?photos.length:0, retaking?targetIndex:undefined);
    try{
      if (!stream?.active) {
        openingSessionCamera = true;
        await prepareCamera({ signal: sessionSignal });
        openingSessionCamera = false;
        cameraRecovery.hidden = true;
        startLightingCheck();
      }
      for (let seconds = countdownSeconds; seconds > 0; seconds--) {
        setStatus('Photo in ' + seconds + '…');
        setStartState(seconds + '…', 'Countdown ' + seconds);
        showCountdownTick(seconds, 'start');
        await waitForSession(1000, sessionSignal);
      }
      countdownOverlay.classList.remove('show');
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
        updateProgress(retaking?photos.length:shot+1);
        if(!retaking&&shot<shots.length-1){
          for (let seconds = shotInterval; seconds > 0; seconds--) {
            const remaining = seconds + (seconds === 1 ? ' second' : ' seconds');
            setStatus('Photo ' + (index + 1) + ' saved. Next in ' + remaining + '.');
            setStartState('Next ' + seconds + 's', 'Next photo in ' + remaining);
            showCountdownTick(seconds, 'between-shots');
            await waitForSession(1000, sessionSignal);
          }
          countdownOverlay.classList.remove('show');
        }
      }
      cancelSessionButton.hidden=true;
      stopPoseCoach();stopLightingCheck();stopCamera();video.style.removeProperty('--live-filter');
      if (!retaking) capturedAt=new Date();
      setStatus(retaking?'Photo retaken. Preparing your keepsake...':'Preparing your keepsake...');setStartState('Developing...','Developing photo strip');
      $('#progressText').textContent=photoCount===1?'Photo captured':'All '+photoCount+' photos captured';
      if (!retaking) openPersonalize();
      else if (!returnToPersonalize) await showPrintTheater();
    }catch(error){
      if (activeSession?.signal !== sessionSignal) return;
      countdownOverlay.classList.remove('show');
      if(sessionSignal.aborted){retakeMessage = 'Retake canceled. Your original photo is still in the strip.';setStatus(retaking?'Retake canceled. Your photos are safe.':'Session canceled. Your captured photos are safe.')}
      else if (returnToPersonalize) {
        retakeMessage = openingSessionCamera
          ? 'Could not open the camera. Connect a camera or allow access in your browser, then try again.'
          : 'Retake did not finish. Your original photo is still in the strip.';
      }
      else if (openingSessionCamera) showStudioCameraError(error);
      else{console.error('Photobooth session failed:',error);setStatus('That shot did not finish. Please try again.');toast('The photo session was interrupted. Please try again.')}
    }finally{
      if (activeSession?.signal === sessionSignal) {
        cancelSessionButton.hidden=true;cancelSessionButton.disabled=false;cancelSessionButton.textContent='Cancel session';
        setCaptureControls(false);busy=false;shutter.disabled=!cameraRecovery.hidden;setStartState('Start','Start photo session');activeSession=null;updateProgress(photos.length);
        if (returnToPersonalize) {
          cameraAttempt++;
          stopPoseCoach();
          stopLightingCheck();
          stopCamera();
          openPersonalize(targetIndex, retakeMessage);
          if (!retakeMessage) announcePrint('Photo ' + (targetIndex + 1) + ' replaced.');
        } else if (!retaking && !$('#cameraScreen').hidden) {
          setCurrentStep('setup');
          if (cameraRecovery.hidden) shutter.focus({ preventScroll: true });
        }
      }
    }
  }
  shutter.addEventListener('click',()=>{if(!cameraOpening){setCurrentStep('shoot');void session()}});
  function setStartState(label:string,accessibleLabel:string):void{const text=shutter.querySelector<HTMLElement>('.start-button-label');if(text)text.textContent=label;else shutter.textContent=label;shutter.setAttribute('aria-label',accessibleLabel)}
  const isEditingTarget=(target:EventTarget|null):boolean=>target instanceof HTMLElement&&(target.isContentEditable||Boolean(target.closest('input,textarea,select,[contenteditable="true"]')));
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&busy){event.preventDefault();if(!cancelSessionButton.disabled)cancelSessionButton.click();return}
    if(isEditingTarget(event.target)||event.altKey||event.ctrlKey||event.metaKey||(!shortcutsPopover.hidden)||(!photoZoom.hidden)||$('#boothApp').classList.contains('hidden')||$('#printTheater').classList.contains('open'))return;
    if (!personalizeScreen.hidden || document.querySelector('.studio-picker:popover-open') || event.defaultPrevented || busy || cameraOpening) return;
    if(event.key===' '){
      if(event.repeat||event.target instanceof HTMLButtonElement||shutter.disabled)return;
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
  for (const group of [studioTemplates, personalizeTemplates]) {
    for (const { id, groupStart } of TEMPLATES) {
      if (!groupStart) continue;
      const heading = document.createElement('p');
      heading.className = 'studio-template-group';
      heading.textContent = groupStart;
      group.get(id)?.before(heading);
    }
  }
  updateSetupTemplateTiles();
  syncPrintOptions();
  updateProgress(0);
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
  let resultBuildId = 0, resultDeadline: ReturnType<typeof setTimeout> | null = null;
  let previewCache: { key: string; ready: Promise<void> } | undefined;
  let exportCache: { key: string; ready: Promise<Blob> } | undefined;
  let thumbnailKey = '';
  let templateThumbnailCount = 0;

  function updateSetupTemplateTiles(): void {
    for (const template of TEMPLATES) {
      const tile = studioTemplates.get(template.id);
      tile?.querySelector('canvas')?.remove();
      tile?.prepend(drawTemplateThumbnail(template, photoCount));
    }
  }

  function printSnapshot() {
    return {
      sources: [...photos],
      template: sessionTemplate(),
      mood: preferences.mood,
      ...printText(),
    };
  }

  function describePrint(snapshot: ReturnType<typeof printSnapshot>): string {
    return [snapshot.template.name + ' photo strip', snapshot.header, snapshot.caption, snapshot.label, snapshot.date].filter(Boolean).join(', ');
  }

  function revokeResultUrl(): void {
    if (stripObjectUrl) {
      $<HTMLImageElement>('#printStripImage').removeAttribute('src');
      URL.revokeObjectURL(stripObjectUrl);
      stripObjectUrl = null;
    }
  }

  function invalidateStripOutput(): void {
    previewCache = undefined;
    exportCache = undefined;
    revokeResultUrl();
  }

  async function preparePrint(snapshot: ReturnType<typeof printSnapshot>): Promise<DecodedPhoto[]> {
    const [images] = await Promise.all([
      withTimeout(Promise.all(snapshot.sources.map(src => loadPhoto(src))), 6500, 'Strip photo decoding'),
      loadPrintFonts(snapshot.template),
    ]);
    return images;
  }

  function paintSnapshot(canvas: HTMLCanvasElement, snapshot: ReturnType<typeof printSnapshot>, images: DecodedPhoto[], width: number): void {
    paintStrip(canvas, snapshot.template, images, getFilterCss(snapshot.mood), snapshot, width);
  }

  function renderStrip(): Promise<void> {
    const snapshot = printSnapshot();
    const key = JSON.stringify(snapshot);
    if (previewCache?.key === key) return previewCache.ready;
    const ready = preparePrint(snapshot).then(images => {
      if (previewCache?.key !== key) return;
      const canvas = $('#stripCanvas');
      paintSnapshot(canvas, snapshot, images, PREVIEW_WIDTH);
      canvas.setAttribute('aria-label', describePrint(snapshot));
      $('#personalizeRenderError').hidden = true;
    }).catch(error => {
      if (previewCache?.key !== key) return;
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
    preferences.compactCaption = preferences.compactCaption.trim();
    if (preferences.photoLabel !== null) preferences.photoLabel = preferences.photoLabel.trim();
    if (preferences.headerText !== null) preferences.headerText = preferences.headerText.trim();
    syncPrintOptions();
    storePrintPreferences();
    hidePersonalize();
    void showPrintTheater().then(() => {
      if (printTheater.classList.contains('print-complete')) $('#printSave').focus({ preventScroll: true });
    });
  }

  captionInput.addEventListener('input', () => {
    const field = preferences.template.compactFooter ? 'compactCaption' : 'caption';
    preferences[field] = captionInput.value.slice(0, CAPTION_LIMIT);
    storePrintPreferences();
    queuePreview();
  });
  photoLabelInput.addEventListener('input', () => {
    preferences.photoLabel = photoLabelInput.value.slice(0, PHOTO_LABEL_LIMIT);
    storePrintPreferences();
    queuePreview();
  });
  headerInput.addEventListener('input', () => {
    preferences.headerText = headerInput.value.slice(0, HEADER_LIMIT);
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
  function resetStripSession(): void {
    printTheater.classList.remove('open','processing','feeding','printed','released','print-complete','is-building','has-error');
    resultBuildId++;if(resultDeadline)clearTimeout(resultDeadline);resultDeadline=null;
    const resultImage=$<HTMLImageElement>('#printStripImage');resultImage.hidden=true;resultImage.removeAttribute('src');revokeResultUrl();
    printTheater.hidden=true;printTheater.setAttribute('aria-hidden','true');$('#cameraScreen').hidden=false;
    hidePersonalize();
    document.body.classList.remove('is-printing');
    photoChoices.replaceChildren();
    thumbnailKey = '';
    $('#stripCanvas').width = 0;
    clearCapturedPhotos();invalidateStripOutput();
    placeStepperInBooth();
    setCurrentStep('setup');
    updateProgress(0);
    $('#progressText').textContent='Your strip';
  }
  async function startNewStrip():Promise<void>{
    setScreenVisibility('booth', true);
    resetStripSession();
    window.scrollTo({ top: 0, behavior: 'instant' });
    await restartStudioCamera();
  }
  $('#printTakeAnother').addEventListener('click',()=>{
    if(!printTheater.classList.contains('print-complete'))return;
    if(window.confirm('Start another session? This will discard your current photo strip.'))void startNewStrip();
  });
  function confetti(){const box=$('#confetti');box.innerHTML='';const colors=['#f1b8b1','#e8cf9e','#b6cbb8','#d7b9d0','#f2dcaa'];for(let i=0;i<70;i++){const el=document.createElement('i');el.style.left=Math.random()*100+'%';el.style.background=colors[i%colors.length];el.style.animationDelay=Math.random()*.75+'s';el.style.animationDuration=(1.6+Math.random()*1.4)+'s';el.style.transform=`rotate(${Math.random()*360}deg)`;box.appendChild(el)}setTimeout(()=>box.innerHTML='',3400)}
  async function canvasBlob(): Promise<Blob | null> {
    // Done, Save, and Share reuse the same encoded print until an edit changes the snapshot.
    const snapshot = printSnapshot();
    const key = JSON.stringify(snapshot);
    if (exportCache?.key !== key) {
      const ready = preparePrint(snapshot).then(async images => {
        const canvas = document.createElement('canvas');
        paintSnapshot(canvas, snapshot, images, printExportWidth(snapshot.template, images.length, snapshot));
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
    if (buildId !== resultBuildId || !stripObjectUrl) return;
    downloadStripUrl(stripObjectUrl, name);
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
      } else if (stripObjectUrl) {
        downloadStripUrl(stripObjectUrl, file.name);
        toast('Image downloaded — it is ready to share');
      }
    } catch (error) {
      if (errorName(error) !== 'AbortError') toast('Sharing is unavailable in this browser');
    }
  });
  const themeButton = $('#themeMode');
  themeButton.addEventListener('click', () => {
    const dark = document.documentElement.dataset.mode !== 'dark';
    document.documentElement.dataset.mode = dark ? 'dark' : 'light';
    themeButton.setAttribute('aria-pressed', String(dark));
    $('#modeIcon').innerHTML = dark
      ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>'
      : '<path d="M20.2 15.4A8.5 8.5 0 0 1 8.6 3.8 8.5 8.5 0 1 0 20.2 15.4Z"/>';
  });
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
    // Homepage samples use Pablo Stanley's CC0 Open Doodles in top-to-bottom order.
    const heroStripArt=[
      {src:sampleSelfie,alt:'A person taking a selfie and making a peace sign.'},
      {src:sampleHeart,alt:'A person holding a heart.'},
      {src:sampleSitting,alt:'A person sitting and looking to the side.'},
      {src:sampleDance,alt:'A person dancing.'},
    ] as const;
    const sampleStripPhotos=$<HTMLDivElement>('#sampleStripPhotos');
    const sampleStripImages=heroStripArt.map(art=>{
      const image = new Image(240, 220);
      image.className = 'sample-strip-photo';
      image.alt = art.alt;
      image.decoding = 'async';
      image.fetchPriority = 'high';
      image.src = art.src;
      return image;
    });
    sampleStripPhotos.replaceChildren(...sampleStripImages);
    $<HTMLImageElement>('[data-how-camera-photo]').src = heroStripArt[0].src;
    $('#howSampleStrip').replaceChildren(...heroStripArt.map(({ src }) => {
      const image = new Image(240, 220);
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.src = src;
      return image;
    }));
    const samplePrinterWrap=$<HTMLDivElement>('.sample-printer-wrap');
    function updateHeroStripMask():void{samplePrinterWrap.classList.toggle('is-bleeding',samplePrinterWrap.scrollHeight>samplePrinterWrap.clientHeight+1)}
    new ResizeObserver(updateHeroStripMask).observe(samplePrinterWrap);
    const sampleStripImagesDecoded=Promise.all(sampleStripImages.map(image=>image.decode())).then(()=>true).catch(error=>{console.error('Homepage sample strip images could not be decoded:',error);return false});

  const templateExamples = TEMPLATES.filter(template => ['classic', 'midnight', 'cloudy'].includes(template.id));
  for (const template of templateExamples) {
    const chip = document.createElement('span');
    const swatch = document.createElement('i');
    swatch.className = 'how-template-swatch';
    swatch.style.setProperty('--swatch-paper', template.paper);
    swatch.style.setProperty('--swatch-border', template.border);
    chip.classList.toggle('is-selected', template.id === 'classic');
    chip.append(swatch, template.name);
    $('#howTemplateExamples').append(chip);
  }

  const loadingScreen = $('#loadingScreen');
  const loadingContent = $('#loadingContent');
  const loadingStatus = $('#loadingStatus');
  const loadingHint = $('#loadingHint');
  const loadingError = $('#loadingError');
  const boothEntryButtons = [$('#beginBooth'), $<HTMLButtonElement>('#beginBoothAgain')];

  // Pair existing templates and moods so the sample and the booth use the same print renderer.
  const featuredLooks = [
    { name: 'Classic Four-Cut', templateId: 'classic', moodId: 'bw' },
    { name: 'Soft Milk', templateId: 'minimal', moodId: 'soft' },
    { name: 'Midnight Film', templateId: 'midnight', moodId: 'cool' },
  ] as const;
  const featuredStripCards = $('#featuredLooks');
  const featuredPreviews = featuredLooks.flatMap(look => {
    const template = TEMPLATES.find(item => item.id === look.templateId);
    const mood = MOODS.find(item => item.id === look.moodId);
    if (!template || !mood) return [];
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'featured-look';
    button.setAttribute('aria-label', 'Try ' + look.name);
    button.setAttribute('aria-description', `${template.name} template, ${mood.name} mood, 4 photos`);
    const art = document.createElement('span');
    art.className = 'featured-look-art';
    const preview = drawTemplateThumbnail(template, 4);
    art.append(preview);
    const name = document.createElement('strong');
    name.textContent = look.name;
    const details = document.createElement('span');
    details.className = 'featured-look-details';
    details.textContent = `${template.name} · ${mood.name}`;
    button.append(art, name, details);
    button.addEventListener('click', () => {
      preferences.template = template;
      preferences.paper = undefined;
      ratioInputs[0].checked = true;
      preferences.mood = mood.id;
      photoCountSelect.value = '4';
      photoCountSelect.dispatchEvent(new Event('change'));
      updatePrintOptions();
      openBoothFromHome();
    });
    boothEntryButtons.push(button);
    featuredStripCards.append(button);
    return [{ preview, template, mood }];
  });
  const featuredObserver = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    featuredObserver.disconnect();
    void sampleStripImagesDecoded.then(async decoded => {
      if (!decoded) return;
      for (const { preview, template, mood } of featuredPreviews) {
        await loadPrintFonts(template);
        paintStrip(preview, template, sampleStripImages, mood.filter, {
          caption: CAPTION_DEFAULT, date: '', label: '', header: '',
        }, 232);
      }
    }).catch(error => console.warn('Featured look previews could not be loaded:', error));
  }, { rootMargin: '240px' });
  featuredObserver.observe(featuredStripCards);

  function hideLoading(): void {
    setScreenVisibility('loading', false);
    loadingScreen.classList.remove('is-visible');
  }

  function cameraErrorMessage(error: unknown, accessGranted = true): string {
    const name = errorName(error);
    if (errorProperty(error, 'message')?.startsWith('Camera setup timed out')) {
      return accessGranted
        ? 'The camera was allowed, but the preview did not start. Check that the camera is connected and try again.'
        : 'The camera request took too long. Check for a permission prompt near the address bar, then try again.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No camera was found. Connect a camera or try the booth on another device.';
    }
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Camera access was blocked. Open the site controls near your browser address bar, set Camera to Allow, then try again.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Your camera may be in use by another app. Close that app and try again.';
    }
    return 'Check that your camera is connected and allowed in your browser, then try again.';
  }

  async function beginCameraSetup(): Promise<void> {
    const attempt = ++cameraAttempt;
    let accessGranted = false;
    loadingStatus.textContent = 'Waiting for camera access…';
    loadingHint.hidden = false;
    loadingError.classList.add('hidden');
    loadingContent.classList.remove('hidden');
    setScreenVisibility('loading', true);
    loadingScreen.classList.add('is-visible');
    loadingScreen.focus({ preventScroll: true });
    setScreenVisibility('home', false);
    window.scrollTo({ top: 0, behavior: 'instant' });
    try {
      await prepareCamera({ onAccessGranted: () => {
        accessGranted = true;
        loadingStatus.textContent = 'Starting your camera…';
        loadingHint.hidden = true;
      } });
      if (attempt !== cameraAttempt) return;
      setScreenVisibility('booth', true);
      placeStepperInBooth();
      hideLoading();
      startPoseCoach();
      startLightingCheck();
      shutter.focus({ preventScroll: true });
    } catch (error) {
      if (attempt !== cameraAttempt) return;
      cameraAttempt++;
      stopCamera();
      $('#loadingErrorText').textContent = cameraErrorMessage(error, accessGranted);
      loadingContent.classList.add('hidden');
      loadingError.classList.remove('hidden');
      $('#retryCamera').focus({ preventScroll: true });
    }
  }

  function returnHome(): void {
    cameraAttempt++;
    activeSession?.abort();
    activeSession = null;
    busy = false;
    cameraOpening = false;
    cameraRecovery.hidden = true;
    stopPoseCoach();
    stopLightingCheck();
    stopCamera();
    closeShortcutsPopover(false);
    closePhotoZoom(false);
    for (const picker of $$('.studio-picker:popover-open')) picker.hidePopover();
    setScreenVisibility('booth', false);
    resetStripSession();
    setCaptureControls(false);
    cancelSessionButton.hidden = true;
    countdownOverlay.classList.remove('show');
    shutter.disabled = false;
    setStartState('Start', 'Start photo session');
    setStatus('');
    homeSettings.classList.remove('is-expanded');
    syncSettingsButton();
    hideLoading();
    setScreenVisibility('home', true);
    boothEntryButtons.forEach(button => { button.disabled = false; });
    window.scrollTo({ top: 0, behavior: 'instant' });
    $('#beginBooth').focus({ preventScroll: true });
  }

  function openBoothFromHome(): void {
    boothEntryButtons.forEach(entry => { entry.disabled = true; });
    void beginCameraSetup();
  }
  for (const button of boothEntryButtons.slice(0, 2)) {
    button.addEventListener('click', openBoothFromHome);
  }
  $('#retryCamera').addEventListener('click', () => { void beginCameraSetup(); });
  $('#cancelCameraSetup').addEventListener('click', returnHome);
  $('#backHome').addEventListener('click', returnHome);
  for (const link of $$<HTMLAnchorElement>('[data-return-home]')) {
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if ((busy || photos.length) && !window.confirm('Return home? Your current photo session will be discarded.')) return;
      returnHome();
    });
  }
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
