import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup,seedCase} from './support.js';

const LIMA='America/Lima';
// Pin the clock to Wednesday 2026-11-18, 10:00 in America/Lima, so business-day math is
// deterministic regardless of when the suite runs. Only Date is faked; timers are left real so
// the embedded database keeps working.
const WEDNESDAY=Date.UTC(2026,10,18,15,0,0);

type Fx=Awaited<ReturnType<typeof setup>>;
async function approvedCalendar(x:Fx){const id=randomUUID();await x.db.query("INSERT INTO calendars(id,firm_id,name,timezone,approved) VALUES($1,$2,'Calendario',$3,true)",[id,x.firm,LIMA]);return id;}
async function noticeOn(x:Fx,caseId:string,registeredAt:string){const id=randomUUID();await x.db.query("INSERT INTO notices(id,firm_id,case_id,registered_by,received_at,registered_at,data) VALUES($1,$2,$3,$4,$5,$5,'{}')",[id,x.firm,caseId,x.users.lawyer.id,registeredAt]);return id;}
async function deadlineRow(x:Fx,caseId:string,noticeId:string,status:string,dueOn:string,responsible?:string,backup?:string){const id=randomUUID();await x.db.query("INSERT INTO deadlines(id,firm_id,case_id,notice_id,registered_by,revision_id,status,due_on,responsible_id,backup_id,data) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'{}')",[id,x.firm,caseId,noticeId,x.users.lawyer.id,randomUUID(),status,dueOn,responsible??x.users.lawyer.id,backup??x.users.otherLawyer.id]);return id;}

// A19 — R18: the scheduler escalates an unverified deadline once it has aged, alerts immediately on
// due-today and overdue ones and on the 1/2/5 business-day thresholds, ignores far-off active ones,
// and never duplicates a logical alert for the same day.
test('deadline scheduler alerts on due/threshold/escalation, ignores far-off, and dedupes per day (A19, R18)',async(t)=>{
 const x=await setup();try{
  await approvedCalendar(x);
  const {caseId}=await seedCase(x);
  const recent='2026-11-18T09:00:00Z',twoBusinessAgo='2026-11-16T10:00:00Z';
  const dDueToday=await deadlineRow(x,caseId,await noticeOn(x,caseId,recent),'active','2026-11-18');
  const dOverdue=await deadlineRow(x,caseId,await noticeOn(x,caseId,recent),'overdue_unfiled','2026-11-13');
  const dThreshold=await deadlineRow(x,caseId,await noticeOn(x,caseId,recent),'active','2026-11-20'); // +2 business days
  const dEscalation=await deadlineRow(x,caseId,await noticeOn(x,caseId,twoBusinessAgo),'pending_verification','2027-06-01');
  const dFuture=await deadlineRow(x,caseId,await noticeOn(x,caseId,recent),'active','2027-06-01');

  t.mock.timers.enable({apis:['Date'],now:WEDNESDAY});
  const first=await x.runtime.worker.schedule();
  assert.equal(first.scheduled,4);
  const alerted=async()=>new Set((await x.db.query("SELECT resource_id FROM jobs WHERE firm_id=$1 AND kind='deadline_alert'",[x.firm])).rows.map(r=>r.resource_id));
  const set=await alerted();
  for(const id of [dDueToday,dOverdue,dThreshold,dEscalation])assert.ok(set.has(id),'expected alert for '+id);
  assert.ok(!set.has(dFuture),'far-off active deadline must not alert');
  assert.equal(set.size,4);
  // A second run on the same day is a no-op: the dedupe key already exists.
  const second=await x.runtime.worker.schedule();
  assert.equal(second.scheduled,0);
  assert.equal((await alerted()).size,4);
 }finally{await x.close();}
});

// A22 — R19: once the check time has passed on a business day, an unconfirmed mailbox alerts its
// backup and supervisor; a mailbox already confirmed for the day stays silent.
test('mailbox scheduler alerts backup and supervisor when unconfirmed, and a confirmed day silences it (A22, R19)',async(t)=>{
 const x=await setup();try{
  const cal=await approvedCalendar(x);
  const mailbox=async(checkTime:string)=>{const id=randomUUID();await x.db.query('INSERT INTO mailboxes(id,firm_id,responsible_id,backup_id,supervisor_id,calendar_id,data) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,x.firm,x.users.lawyer.id,x.users.assistant.id,x.users.otherLawyer.id,cal,JSON.stringify({alias:'Casilla',checkTime,timezone:LIMA})]);return id;};
  const unconfirmed=await mailbox('09:00');
  const confirmed=await mailbox('09:00');
  await x.db.query("INSERT INTO daily_checks(id,firm_id,mailbox_id,checked_by,date,notice_count) VALUES($1,$2,$3,$4,'2026-11-18',0)",[randomUUID(),x.firm,confirmed,x.users.lawyer.id]);

  t.mock.timers.enable({apis:['Date'],now:WEDNESDAY});
  await x.runtime.worker.schedule();
  const jobs=(await x.db.query("SELECT resource_id,data FROM jobs WHERE firm_id=$1 AND kind='coverage_alert'",[x.firm])).rows;
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].resource_id,unconfirmed);
  assert.deepEqual([...jobs[0].data.recipientIds].sort(),[x.users.assistant.id,x.users.otherLawyer.id].sort());
 }finally{await x.close();}
});

// A21 — R19: when the mail provider fails, the delivery is recorded as failed (never as read) and
// the job stays retriable; a case-scoped alert is never delivered to someone without case access,
// so no case information reaches them.
test('mail failure keeps the delivery failed and retriable, and case alerts skip accounts without access (A21, R19)',async()=>{
 const x=await setup();try{
  delete process.env.SMTP_HOST;delete process.env.MAIL_FROM;
  const {caseId}=await seedCase(x);
  // A firm lawyer with no grant on this case, set as the deadline's responsible so the notification
  // loop reaches them first and must skip them before it ever attempts to send.
  const stranger=randomUUID();
  await x.db.query('INSERT INTO users(id,firm_id,person_id,email,name,role) VALUES($1,$2,$3,$4,$5,$6)',[stranger,x.firm,randomUUID(),'stranger@example.test','Stranger','lawyer']);
  const noticeId=randomUUID();
  await x.db.query("INSERT INTO notices(id,firm_id,case_id,registered_by,received_at,data) VALUES($1,$2,$3,$4,now(),'{}')",[noticeId,x.firm,caseId,x.users.lawyer.id]);
  const deadlineId=randomUUID();
  await x.db.query("INSERT INTO deadlines(id,firm_id,case_id,notice_id,registered_by,revision_id,status,due_on,responsible_id,backup_id,data) VALUES($1,$2,$3,$4,$5,$6,'active','2026-11-20',$7,$8,'{}')",[deadlineId,x.firm,caseId,noticeId,x.users.lawyer.id,randomUUID(),stranger,x.users.lawyer.id]);
  const jobId=randomUUID();
  await x.db.query("INSERT INTO jobs(id,firm_id,requested_by,case_id,kind,resource_id,dedupe_key,status,available_at) VALUES($1,$2,$3,$4,'deadline_alert',$5,$6,'queued',now()-interval '1 minute')",[jobId,x.firm,x.users.manager.id,caseId,deadlineId,'alert:'+jobId]);

  const result=await x.runtime.worker.runOnce();
  assert.equal(result.status,'retry_pending');
  assert.equal(result.code,'SERVICE_NOT_CONFIGURED');
  // The job is queued again for a later retry, carrying the failure code.
  const job=(await x.db.query('SELECT status,attempts,error_code FROM jobs WHERE id=$1',[jobId])).rows[0];
  assert.equal(job.status,'queued');
  assert.equal(job.error_code,'SERVICE_NOT_CONFIGURED');
  assert.ok(job.attempts>=1);
  // The responsible-with-access delivery is recorded as failed, never as read/accepted.
  const reachable=(await x.db.query('SELECT status FROM deliveries WHERE firm_id=$1 AND user_id=$2',[x.firm,x.users.lawyer.id])).rows;
  assert.equal(reachable.length,1);
  assert.equal(reachable[0].status,'failed');
  // The account without case access got no delivery at all: the case alert carried no information to them.
  const skipped=(await x.db.query('SELECT 1 FROM deliveries WHERE firm_id=$1 AND user_id=$2',[x.firm,stranger])).rows;
  assert.equal(skipped.length,0);
 }finally{await x.close();}
});
