import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// Run against `npm run preview --workspace=@contentflow/web -- --port 4173`.
// All API traffic is intercepted. This verifies UI behavior without publishing or spending credits.
const origin=process.env.SMOKE_ORIGIN || 'http://127.0.0.1:4173';
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1280,height:900}});
const errors=[];page.on('pageerror',error=>errors.push(error.message));
const user={id:'smoke-user',email:'smoke@example.com',name:'Smoke User',username:'smoke',phone:'0000000000',country:'Ghana',role:'user',emailVerified:true,planName:'Scale'};
let campaign=null,preferences=[{id:'preference',note:'Use a calm, specific voice',scope:'text',kind:'rule'}];
const operations=[];
await page.addInitScript(user=>{
  localStorage.setItem('force_auth_reset_v8','1');localStorage.setItem('dw_onboarded','1');
  localStorage.setItem('auth_token','smoke-token');localStorage.setItem('auth_session','true');localStorage.setItem('auth_user',JSON.stringify(user));
},user);
await page.route('**/api/**',async route=>{
  const request=route.request(),path=new URL(request.url()).pathname,method=request.method();
  let data={success:true,data:[],organizations:[],notifications:[],memories:[],tasks:[],agents:[],credits:100000};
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
    if(['start','resume'].includes(operation))assert.equal(request.postDataJSON().confirm,true);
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
  await page.getByLabel('Name',{exact:true}).fill('Thirty-day launch');
  await page.getByLabel('Goal, offer, audience, and company facts').fill('Sell our verified skincare offer to returning customers in Ghana.');
  await page.getByLabel('facebook',{exact:true}).check();
  await page.getByLabel('This many posts on each platform per day').check();
  await page.getByRole('button',{name:'Review credit estimate'}).click();
  const start=page.getByRole('button',{name:'Start generation'});await start.waitFor();
  assert.equal(campaign.total,720);assert.equal(await start.isDisabled(),true);
  await page.getByLabel(/I approve generation/).check();await start.click();
  await page.getByRole('button',{name:'Pause after current batch'}).click();
  const resume=page.getByRole('button',{name:'Resume remaining posts'});await resume.waitFor();assert.equal(await resume.isDisabled(),true);
  await page.getByLabel(/I approve generation/).check();await resume.click();
  assert.deepEqual(operations,['start','pause','resume']);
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
  assert.deepEqual(errors,[]);
  console.log('PASS: campaign quote, confirmation, pause/resume; memory edit/delete; visual memory; mobile overflow; no page errors.');
} finally {await browser.close();}
