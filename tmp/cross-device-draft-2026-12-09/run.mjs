import { chromium, devices } from '/Users/gundam/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
if (!process.env.QCHECK_E2E_PASSWORD) throw new Error('Set QCHECK_E2E_PASSWORD for the demo test account');
const base='http://127.0.0.1:3107';
const out=fileURLToPath(new URL('./',import.meta.url));
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const mobile=await browser.newContext({...devices['iPhone 13'],baseURL:base,reducedMotion:'reduce'});
const desktop=await browser.newContext({viewport:{width:1440,height:1000},baseURL:base,reducedMotion:'reduce'});
const steps=[];
const mark=(name,details={})=>{steps.push({name,...details});console.log(JSON.stringify(steps.at(-1)));};
let phone,pc;
async function login(context){
 const auth=await context.request.post('/api/auth/login',{headers:{origin:base},data:{employeeCode:'TRW1001',password:process.env.QCHECK_E2E_PASSWORD,next:'/home'}});
 assert.equal((await auth.json()).status,'success');
 await context.addInitScript(()=>localStorage.setItem('qcheck.displayMode.v1','lite'));
 const page=await context.newPage();
 page.setDefaultTimeout(15000);
 await page.addLocatorHandler(page.locator('[data-display-lag-dialog][open]'), async dialog => { await dialog.locator('button').last().click(); });
 await page.goto('/home');
 return page;
}
try {
 phone=await login(mobile); pc=await login(desktop);
 mark('signed-in-separate-contexts',{mobile:phone.viewportSize(),desktop:pc.viewportSize()});
 const claim=await mobile.request.post('/api/inspections/claim',{headers:{origin:base},data:{planId:991,workOrderId:'wo-demo-1',serialPump:`E2E-DRAFT-${Date.now()}`,role:'QC',serialEntryMode:'MANUAL',entryMode:'LIVE'}});
 const claimed=await claim.json();
 assert.equal(claimed.status,'claimed',JSON.stringify(claimed));
 const id=claimed.inspection.id;
 const path=`/inspections/${id}`;
 const key=`qcheck_draft_${id}`;
 assert.equal(await pc.evaluate(k=>localStorage.getItem(k),key),null);
 mark('desktop-has-no-local-draft');
 await phone.goto(path);
 await phone.getByRole('button',{name:'เริ่มเช็คลิสต์',exact:true}).click();
 for(let seq=1;seq<=12;seq++){
  await phone.getByRole('button',{name:`เริ่มตรวจหัวข้อที่ ${seq}`,exact:true}).click();
  await phone.getByRole('button',{name:/Pass ปกติ/}).click();
  await phone.getByRole('button',{name:'ถัดไป ▶',exact:true}).click();
 }
 await phone.getByRole('button',{name:'เริ่มตรวจหัวข้อที่ 13',exact:true}).click();
 const pass=phone.getByRole('button',{name:/✓ Pass ปกติ/});
 for(let i=0;i<5;i++)await pass.nth(i).click();
 await phone.getByRole('button',{name:/⊘ N\/A ไม่มีในรุ่นนี้/}).nth(5).click();
 const next=phone.getByRole('button',{name:/ยืนยันและไปหัวข้อที่ 14/});
 assert.equal(await next.isDisabled(),true);
 await phone.getByRole('button',{name:'ยังไม่ได้กรอกค่าที่วัดได้ · แตะเพื่อกรอก'}).click();
 await phone.locator('#topic-num-29').fill('8.5');
 await phone.waitForFunction(()=>!document.querySelector('.inspection-topic-next')?.disabled);
 assert.equal(await next.isEnabled(),true);
 await phone.screenshot({path:out+'mobile-topic-13.png',fullPage:true});
 mark('mobile-topic13-complete',{pass:5,na:1,value:'8.5',blockedWithoutValue:true,enabledWithValue:true});
 await phone.getByRole('button',{name:'พัก / ยกเลิกตรวจ',exact:true}).click();
 await phone.getByRole('button',{name:'บันทึกร่าง & กลับหน้ารวมงาน',exact:true}).click();
 await phone.waitForURL('**/jobs');
 const stored=await (await mobile.request.get(`/api/inspections/${id}/draft`)).json();
 assert.equal(stored.draft.currentItemId,29);
 assert.equal(stored.draft.confirmedItemIds.length,12);
 assert.equal(stored.draft.answers[29].value,'8.5');
 assert.equal(Object.keys(stored.draft.answers).length,13);
 assert.equal(Object.values(stored.draft.checksByItem[29]).filter(v=>v==='PASS').length,5);
 assert.equal(Object.values(stored.draft.checksByItem[29]).filter(v=>v==='NA').length,1);
 mark('saved-to-server',{currentItemId:29,answeredTopics:13,confirmedTopics:12});
 await pc.goto(path);
 await pc.getByRole('button',{name:'ตรวจต่อจากหัวข้อที่ 13',exact:true}).click();
 assert.equal(await pc.locator('#topic-num-29').inputValue(),'8.5');
 assert.equal(await pc.getByRole('button',{name:/✓ Pass ปกติ/,pressed:true}).count(),5);
 assert.equal(await pc.getByRole('button',{name:/⊘ N\/A ไม่มีในรุ่นนี้/,pressed:true}).count(),1);
 const restored=await pc.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
 assert.deepEqual(restored,stored.draft);
 await pc.screenshot({path:out+'desktop-resumed-topic-13.png',fullPage:true});
 mark('desktop-restores-entire-draft',{exactDraftEquality:true,currentTopic:13,value:'8.5'});
 await pc.reload();
 await pc.getByRole('button',{name:'ตรวจต่อจากหัวข้อที่ 13',exact:true}).click();
 assert.equal(await pc.locator('#topic-num-29').inputValue(),'8.5');
 mark('desktop-reload-keeps-draft');
 await pc.getByRole('button',{name:/ยืนยันและไปหัวข้อที่ 14/}).click();
 await pc.getByRole('button',{name:'เริ่มตรวจหัวข้อที่ 14',exact:true}).waitFor();
 await pc.getByRole('button',{name:'พัก / ยกเลิกตรวจ',exact:true}).click();
 await pc.getByRole('button',{name:'บันทึกร่าง & กลับหน้ารวมงาน',exact:true}).click();
 await pc.waitForURL('**/jobs');
 await phone.goto(path);
 await phone.getByRole('button',{name:'ตรวจต่อจากหัวข้อที่ 14',exact:true}).waitFor();
 const back=await phone.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
 assert.equal(back.currentItemId,30);
 assert.equal(back.confirmedItemIds.length,13);
 assert.deepEqual(back.answers,stored.draft.answers);
 assert.deepEqual(back.checksByItem,stored.draft.checksByItem);
 await phone.screenshot({path:out+'mobile-returned-topic-14.png',fullPage:true});
 mark('phone-gets-newer-desktop-draft',{currentTopic:14,previousAnswersUnchanged:true});
 await fs.writeFile(out+'result.json',JSON.stringify({status:'passed',environment:'isolated demo server, browser mobile emulation, separate browser contexts',steps},null,2));
} catch(error){
 console.error(error);
 if(phone) {console.log('PHONE UI:',await phone.locator('body').innerText());await phone.screenshot({path:out+'failure-mobile.png',fullPage:true}).catch(()=>{});}
 if(pc) {console.log('DESKTOP UI:',await pc.locator('body').innerText());}
 await fs.writeFile(out+'result.json',JSON.stringify({status:'failed',error:String(error),steps},null,2));
 process.exitCode=1;
} finally {await browser.close();}
