import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

// Run against `npm run preview --workspace=@contentflow/web -- --port 4173`.
// All API traffic is intercepted. This verifies UI behavior without publishing or spending credits.
const origin=process.env.SMOKE_ORIGIN || 'http://127.0.0.1:4173';
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1280,height:900}});
page.setDefaultTimeout(10000);
const errors=[];page.on('pageerror',error=>errors.push(error.message));
const user={id:'smoke-user',email:'smoke@example.com',name:'Smoke User',username:'smoke',phone:'0000000000',country:'Ghana',role:'user',emailVerified:true,planName:'Scale'};
let campaign=null,preferences=[{id:'preference',note:'Use a calm, specific voice',scope:'text',kind:'rule'}];
const operations=[];
await page.addInitScript(user=>{
  localStorage.setItem('force_auth_reset_v8','1');if(localStorage.getItem('smoke-show-onboarding')!=='1')localStorage.setItem('dw_onboarded','1');
  localStorage.setItem('auth_token','smoke-token');localStorage.setItem('auth_session','true');localStorage.setItem('auth_user',JSON.stringify(user));
},user);
await page.route('**/api/**',async route=>{
  const request=route.request(),path=new URL(request.url()).pathname,method=request.method();
  let data={success:true,data:[],organizations:[],notifications:[],memories:[],tasks:[],agents:[],credits:100000,integrations:[],platforms:[],posts:[],accounts:[],activities:[],designs:[],categories:[]};
  if(path.endsWith('/blog/posts') && method==='GET')data={success:true,posts:[
    {id:'image',title:'Product image',post_format:'single_image',social_platform:'instagram',source:'chat',status:'draft',featured_image:'/brand/lockup-on-light.png',content:'Image caption'},
    {id:'carousel',title:'Helpful carousel',post_format:'carousel',social_platform:'instagram',source:'chat',status:'draft',content:'Carousel caption',media_assets:[{type:'image',url:'/brand/lockup-on-light.png'},{type:'image',url:'/brand/lockup-on-light.png'}]},
    {id:'video',title:'Launch reel',post_format:'reel',social_platform:'instagram',source:'chat',status:'draft',content:'Reel caption',video_url:'https://example.test/reel.mp4'},
    {id:'text',title:'Short text',post_format:'text',social_platform:'facebook',source:'chat',status:'draft',content:'A text-only update'},
    {id:'article',title:'WordPress article',source:'wordpress',status:'draft',content:'An article'}
  ]};
  if(path==='/api/auth/me')data={success:true,user};
  if(path==='/api/ai/campaigns' && method==='POST') {
    const input=request.postDataJSON();assert.equal(input.as_draft,true);
    const total=input.days*input.posts_per_day*(input.per_platform?input.platforms.length:1);
    campaign={id:'campaign',spec:input,total,cursor:0,estimated_credits:total*2,credits_used:0,status:'quoted'};
    data={success:true,campaign};
  }else if(path==='/api/ai/campaigns')data={success:true,campaigns:campaign?[campaign]:[]};
  else if(path==='/api/ai/campaigns/campaign')data={success:true,campaign,batches:[]};
  else if(path.startsWith('/api/ai/campaigns/campaign/') && method==='POST') {
    const operation=path.split('/').at(-1);operations.push(operation);
    if(['start','resume'].includes(operation))assert.ok(request.postDataJSON().confirm===true || campaign.approved_at);
    if(operation==='start')campaign.approved_at=new Date().toISOString();
    campaign.status=operation==='pause'?'paused':operation==='cancel'?'cancelled':'queued';data={success:true,status:campaign.status};
  }else if(path==='/api/ai/preferences')data={success:true,preferences};
  else if(path==='/api/ai/preferences/preference') {
    if(method==='PUT')preferences=[{...preferences[0],...request.postDataJSON()}];
    if(method==='DELETE')preferences=[];
    data={success:true};
  }else if(path==='/api/ai/taste')data={success:true,taste:{assets:[],examples:[],rules:[]}};
  await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
});
try {
  await page.goto(origin+'/campaign-studio');
  await page.getByRole('heading',{name:'New campaign'}).waitFor();
  await page.getByLabel(/^Name/).fill('Thirty-day launch');
  await page.getByLabel('Goal, offer, audience, and company facts').fill('Sell our verified skincare offer to returning customers in Ghana.');
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'High-volume plan',exact:true}).click();
  await page.getByLabel('facebook',{exact:true}).check();
  await page.getByLabel(/This many posts on each platform per day/).check();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Review credit estimate'}).click();
  const start=page.getByRole('button',{name:'Create drafts'});await start.waitFor();
  assert.equal(campaign.total,720);assert.equal(await start.isDisabled(),true);
  await page.getByLabel(/I approve generation/).check();await start.click();
  await page.getByRole('button',{name:'Pause after current batch'}).click();
  const resume=page.getByRole('button',{name:'Resume remaining posts'});await resume.waitFor();assert.equal(await resume.isDisabled(),false);
  assert.equal(await page.getByLabel(/I approve generation/).count(),0);await resume.click();
  assert.deepEqual(operations,['start','pause','resume']);
  await page.goto(origin+'/posts');
  await page.getByRole('heading',{name:'Product image',exact:true}).waitFor();
  assert.equal(await page.getByRole('article').count(),5);
  await page.getByRole('button',{name:'Images',exact:true}).click();assert.equal(await page.getByRole('article').count(),1);
  await page.getByRole('button',{name:'Carousels',exact:true}).click();
  await page.getByRole('button',{name:'Open preview',exact:true}).click();
  await page.getByRole('button',{name:'Next slide',exact:true}).click();
  await page.getByText('2 / 2',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Reels & video',exact:true}).click();assert.equal(await page.getByRole('article').count(),1);
  await page.getByRole('button',{name:'Open preview',exact:true}).click();
  assert.equal(await page.getByRole('dialog',{name:'Post preview'}).locator('video[controls]').count(),1);
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Text only',exact:true}).click();await page.getByRole('heading',{name:'Short text',exact:true}).waitFor();
  await page.getByRole('button',{name:'WordPress',exact:true}).click();await page.getByRole('heading',{name:'WordPress article',exact:true}).waitFor();
  assert.equal(await page.getByRole('article').count(),1);
  await page.goto(origin+'/memory');
  await page.getByRole('button',{name:'Preferences',exact:true}).click();
  await page.getByLabel('Memory text').fill('Avoid exaggerated claims');
  await page.getByLabel('Memory scope').selectOption('all');
  await Promise.all([
    page.waitForResponse(response=>response.url().endsWith('/api/ai/preferences/preference') && response.request().method()==='PUT'),
    page.getByRole('button',{name:'Save',exact:true}).click(),
  ]);
  assert.equal(preferences[0].note,'Avoid exaggerated claims');assert.equal(preferences[0].scope,'all');
  await page.getByRole('button',{name:'Delete',exact:true}).click();
  await page.getByText('No preferences saved yet.',{exact:false}).waitFor();assert.equal(preferences.length,0);
  await page.getByRole('button',{name:'Images',exact:true}).click();
  await page.getByRole('heading',{name:'Visual references and characters'}).waitFor();
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
  await page.setViewportSize({width:1280,height:900});
  await page.goto(origin+'/guide');
  await page.getByRole('heading',{name:'From your business to your first post.'}).waitFor();
  const navigation=page.getByRole('navigation',{name:'Main navigation'});
  assert.equal(await navigation.getByRole('button',{name:'Posts & calendar',exact:true}).isVisible(),true);
  assert.equal(await navigation.getByRole('button',{name:'Campaigns',exact:true}).isVisible(),true);
  assert.ok(await navigation.getByRole('button',{name:'Browse all tools'}).evaluate(node=>parseFloat(getComputedStyle(node).marginTop)>=40 && parseFloat(getComputedStyle(node).borderTopWidth)>=2));
  await navigation.getByRole('button',{name:'Browse all tools'}).click();
  await navigation.getByRole('button',{name:'Show everyday tools'}).click();
  await page.getByLabel('Find a tour').fill('memory');
  assert.equal(await page.getByRole('button',{name:/Teach your AI.*1-minute tour/}).count(),1);
  await page.getByLabel('Find a tour').fill('');
  await mkdir('test-results',{recursive:true});
  await page.locator('.os-page').evaluate(node=>node.scrollTo(0,0));
  await page.screenshot({path:'test-results/quick-start-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Show me around',exact:true}).click();
  const intro=page.getByRole('dialog',{name:'Your first post, one step at a time'});
  await intro.waitFor();
  await page.waitForFunction(()=>document.activeElement?.hasAttribute('data-tour-primary'));
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Close tour');
  await page.keyboard.press('ArrowRight');
  await page.getByRole('dialog',{name:'1. Teach your AI'}).waitFor();
  await page.keyboard.press('ArrowRight');
  await page.getByRole('dialog',{name:'2. Connect a channel'}).waitFor();
  await page.keyboard.press('ArrowRight');
  await page.getByRole('dialog',{name:'3. Plan your content'}).waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>{const node=document.querySelector('[role="dialog"][aria-modal="true"]');const rect=node?.getBoundingClientRect();return rect && rect.left>=0 && rect.right<=window.innerWidth;},null,{timeout:3000});
  const tourBox=await page.getByRole('dialog',{name:'3. Plan your content'}).boundingBox();
  assert.ok(tourBox && tourBox.x>=0 && tourBox.x+tourBox.width<=390);
  await page.screenshot({path:'test-results/campaign-tour-mobile.png',fullPage:true});
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog').count(),0);
  await page.getByRole('button',{name:'Show me how',exact:true}).click();
  await page.getByRole('dialog',{name:'Three small steps'}).waitFor();
  await page.keyboard.press('Escape');
  await page.goto(origin+'/memory');
  await page.getByRole('button',{name:'Show me how memory works'}).click();
  await page.getByRole('dialog',{name:'Three kinds of memory'}).waitFor();
  await page.getByRole('button',{name:'Next',exact:true}).click();
  await page.getByRole('dialog',{name:'Start with your company'}).waitFor();
  await page.getByRole('button',{name:'Next',exact:true}).click();
  await page.getByRole('dialog',{name:'You control what is remembered'}).waitFor();
  await page.getByRole('button',{name:'Preferences',exact:true}).click();
  await page.getByRole('dialog',{name:'Keep visual references separate'}).waitFor();
  await page.getByRole('button',{name:'Images',exact:true}).click();
  await page.getByRole('dialog',{name:'Tour finished'}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
  await page.getByRole('button',{name:'Start working',exact:true}).click();
  await page.evaluate(()=>{localStorage.setItem('smoke-show-onboarding','1');localStorage.removeItem('dw_onboarded');});
  await page.goto(origin+'/guide');
  await page.getByLabel('Brand or business name').fill('Ghana Refill Studio');
  for(let index=0;index<3;index++)await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Save my brand',exact:true}).click();
  await page.getByRole('heading',{name:'Your brand is saved'}).waitFor();
  await page.getByRole('button',{name:'Open quick start guide',exact:true}).click();
  await page.getByRole('heading',{name:'From your business to your first post.'}).waitFor();
  assert.equal(await page.getByRole('dialog').count(),0);
  await page.evaluate(()=>localStorage.removeItem('smoke-show-onboarding'));
  assert.deepEqual(errors,[]);
  console.log('PASS: campaign quote, confirmation, pause/resume; memory edit/delete; visual memory; mobile overflow; simple navigation; guide search; cross-page tours; keyboard focus; interactive memory tour; onboarding completion; format galleries and media previews; no repeat spending prompt; distinct tools menu; no page errors.');
} finally {await browser.close();}
