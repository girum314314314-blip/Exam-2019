(()=>{
const LIB='https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/';
let ready;
const load=()=>ready||(ready=new Promise((ok,no)=>{const s=document.createElement('script');s.src=LIB+'dist/face-api.js';s.onload=ok;s.onerror=no;document.head.append(s)})
 .then(()=>Promise.all(['tinyFaceDetector','faceLandmark68Net','faceRecognitionNet'].map(n=>faceapi.nets[n].loadFromUri(LIB+'model/'))))
 .catch(e=>{ready=null;throw new Error('Face system could not load. Check the internet.')}));
const read=(img,size=320)=>faceapi.detectAllFaces(img,new faceapi.TinyFaceDetectorOptions({inputSize:size})).withFaceLandmarks().withFaceDescriptors();
const el=(t,p={},...k)=>{const e=Object.assign(document.createElement(t),p);e.append(...k);return e};

let mode=null; // last camera chosen with the switch button
/* camera window: returns a face descriptor, or a photo file when photo=true */
async function camera(photo,turnCheck=true){
 const v=el('video',{autoplay:true,muted:true,playsInline:true}),msg=el('p',{textContent:'Starting camera…'}),stop=el('button',{type:'button',textContent:'Cancel'});
 v.style.cssText='width:min(360px,85vw);border-radius:8px';
 const box=el('div',{},v,msg,stop);box.style.cssText='position:fixed;inset:0;z-index:99999;background:#0b2a7af2;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center';
 document.body.append(box);let open=true,stream,side=photo&&mode===null?'environment':mode||'user',switched=false,busy=false;stop.onclick=()=>open=false;
 const start=async()=>{stream?.getTracks().forEach(t=>t.stop());stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:side}}});
  if(!box.isConnected){stream.getTracks().forEach(t=>t.stop());return}v.srcObject=stream;await v.play()};
 const flip=el('button',{type:'button',textContent:'Switch camera',onclick:async()=>{if(busy)return;busy=true;side=mode=side==='user'?'environment':'user';switched=true;
  try{await start()}catch(e){msg.textContent='That camera could not open. Press Switch camera again.'}busy=false}});
 box.insertBefore(flip,stop);
 try{
  await start();
  if(photo){msg.textContent='Look at the camera.';const b=el('button',{type:'button',textContent:'Take photo'});box.insertBefore(b,stop);
   await new Promise(r=>{b.onclick=r;stop.onclick=()=>{open=false;r()}});if(!open)return null;
   const c=el('canvas',{width:v.videoWidth,height:v.videoHeight});c.getContext('2d').drawImage(v,0,0);
   const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.9));return new File([blob],'camera.jpg',{type:'image/jpeg'})}
  await load();let front=null,turn0=0,shots=[];const average=()=>Array.from(shots[0],(_,i)=>shots.reduce((t,d)=>t+d[i],0)/shots.length);const end=Date.now()+45000;
  while(open&&Date.now()<end){
   if(switched){shots=[];front=null;switched=false}
   if(busy||v.readyState<2){await new Promise(r=>setTimeout(r,200));continue}
   const f=await read(v);
   if(f.length!==1){msg.textContent=f.length?'Only one person in front of the camera.':'Put your face in the picture.'}
   else{const p=f[0].landmarks.positions,turn=(p[30].x-p[0].x)/(p[16].x-p[0].x);
    if(!front){if(turn>.35&&turn<.65&&f[0].detection.score>.45){shots.push(f[0].descriptor);turn0=turn;msg.textContent='Hold still…';
      if(shots.length===3){front=average();if(!turnCheck)return front}}
     else msg.textContent='Look straight at the camera, in good light.'}
    else if(Math.abs(turn-turn0)>.09)return front;
    else msg.textContent='Now turn your head slowly to one side.'}
   await new Promise(r=>setTimeout(r,30))}
  if(open)throw new Error('Face check timed out at this step: '+msg.textContent);return null
 }finally{stream?.getTracks().forEach(t=>t.stop());box.remove()}
}
const button=(text,fn)=>el('button',{type:'button',textContent:text,onclick:async()=>{try{await fn()}catch(e){alert(e.message)}}});

/* ---------- fingerprint (the device's own screen lock, through WebAuthn) ---------- */
const FP='wgss_fp';
const saved=()=>JSON.parse(localStorage.getItem(FP)||'{}');
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
const rand=n=>crypto.getRandomValues(new Uint8Array(n));
const supported=()=>{if(!window.PublicKeyCredential)throw new Error('Fingerprint needs HTTPS and a device with a fingerprint reader.')};
async function addFinger(record,label){
 supported();
 const c=await navigator.credentials.create({publicKey:{challenge:rand(32),rp:{name:'Wolkite Secondary School'},
  user:{id:rand(32),name:label,displayName:label},pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],
  authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'required',userVerification:'required'},timeout:60000}});
 const all=saved();all[b64(c.rawId)]=record;localStorage.setItem(FP,JSON.stringify(all));alert('Fingerprint is set up on this device.')
}
async function finger(role){
 supported();
 const c=await navigator.credentials.get({publicKey:{challenge:rand(32),userVerification:'required',timeout:60000}});
 const r=saved()[b64(c.rawId)];
 if(!(new Uint8Array(c.response.authenticatorData)[32]&4)||!r||r.role!==role)throw new Error('This fingerprint is not set up for this login.');
 return r
}
const newPassword=(test,rule)=>{const a=prompt('New password ('+rule+')');if(a===null)return null;
 if(!test(a))throw new Error('Password must be '+rule+'.');if(prompt('Type the new password again')!==a)throw new Error('The passwords do not match.');return a};

/* closest registered face; refuses weak or doubtful matches */
const match=(d,list)=>{const m=list.filter(x=>x.face&&x.faceV===3&&x.active!==false).map(s=>({s,x:faceapi.euclideanDistance(d,s.face)})).sort((a,b)=>a.x-b.x);
 return m[0]&&m[0].x<.45&&(!m[1]||m[1].x-m[0].x>=.07)?m[0].s:null};
/* register a face from a live camera scan. The profile photo is never used */
async function register(person,others){
 const d=await camera(false,false); // staff are supervising, so no head turn
 if(!d)return false;
 if(match(d,others.filter(o=>o.id!==person.id)))throw new Error('This face is already registered to another account.');
 person.face=Array.from(d,n=>+n.toFixed(5));person.faceV=3;delete person.faceOf;return true
}

/* ---------- admin page ---------- */
const role=document.getElementById('loginRole');
if(role){
 const accounts=r=>{if(r==='admin'){loadAdmins();return admins}teachers=JSON.parse(localStorage.getItem('wgss_teachers')||'[]');return teachers};
 const fresh=()=>Promise.race([pullFromGmailStorage(true),new Promise(r=>setTimeout(r,2500))]).catch(()=>{});
 const enter=async a=>{if(!a||a.active===false)throw new Error('Not recognized or account inactive.');
  document.getElementById(role.value==='admin'?'adminLoginUser':'teacherLoginUser').value=a.username;
  document.getElementById('adminPassword').value=a.password;await adminLogin()};
 const byFace=async()=>{await fresh();const d=await camera(false);return d?match(d,accounts(role.value))||false:null};
 const byFinger=async()=>{const r=await finger(role.value);await fresh();return accounts(r.role).find(a=>a.id===r.id)};
 document.querySelector('[onclick="adminLogin()"]').after(
  button('Login with face',async()=>{const a=await byFace();if(a!==null)await enter(a)}),
  button('Login with fingerprint',async()=>enter(await byFinger())),
  button('Change password (face + fingerprint)',async()=>{
   const a=await byFinger(),f=await byFace();if(f===null)return;
   if(!a||!f||a.id!==f.id||a.active===false)throw new Error('Face and fingerprint must belong to the same account.');
   const pw=newPassword(p=>p.length>=8,'8 or more characters');if(!pw)return;
   const list=accounts(role.value),me=list.find(x=>x.id===a.id);me.password=pw;
   if(role.value==='admin'){if(me.username==='admin')setAdminPassword(pw);saveAdmins()}else saveTeachers();
   alert('Password changed.')}));
 const mine=()=>currentRole==='admin'?currentAdmin:currentTeacher;
 document.getElementById('headerSessionControls').append(
  button('Register my face',async()=>{const me=mine(),list=accounts(currentRole),a=list.find(x=>x.id===me.id);
   if(await register(a,list)){Object.assign(me,a);currentRole==='admin'?saveAdmins():saveTeachers();alert('Face registered.')}}),
  button('Register my fingerprint',()=>addFinger({role:currentRole,id:mine().id},mine().username)));

 document.getElementById('stuPhoto').after(
  button('Capture with camera',async()=>{const f=await camera(true);if(f){const t=new DataTransfer();t.items.add(f);document.getElementById('stuPhoto').files=t.files}}),
  button('Register student face',async()=>{const s=students.find(x=>x.id===editingStudentId);
   if(!s)throw new Error('Save the student first, then press Edit on that student.');
   if(await register(s,students)){saveStudents();alert('Face registered for '+s.username)}}),
  button('Identify student by face',async()=>{
   const d=await camera(false,false);if(!d)return;const s=match(d,students);
   if(!s)return alert('Not recognized. Check this student ID card by hand.');
   const close=button('Close',()=>card.remove()),img=el('img',{width:140});
   const src=s.photoId&&await loadPhotoFromDB(s.photoId);if(src)img.src=src;
   const card=el('div',{},img,el('h2',{textContent:[s.first,s.father,s.grand].join(' '),style:noGrandRed(s)}),
    el('p',{textContent:'ID: '+s.username}),el('p',{textContent:'Grade '+s.grade+', section '+s.section+', roll '+s.roll}),close);
   card.style.cssText='position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:99999;background:#fff;color:#0b2a7a;border:4px solid #0b2a7a;border-radius:10px;padding:20px;text-align:center';
   document.body.append(card)}));
}

/* ---------- student page ---------- */
const user=document.getElementById('loginUser'),pass=document.getElementById('loginPass');
if(user){
 const post=async body=>(await fetch(getExamCloudUrl(),{method:'POST',body:JSON.stringify(body)})).json();
 const byFace=async()=>{const face=await camera();if(!face)return null;
  const r=await post({action:'faceLogin',username:user.value.trim(),face});
  if(!r.ok)throw new Error({face:'Face not recognized. Use your password or ask your teacher.',wait:'Too many tries. Wait 10 minutes.',off:'Face login is turned off. Use your password.'}[r.error]||'Could not check your face. Ask your teacher.');
  return r};
 const enter=async(u,p)=>{user.value=u;pass.value=p;await studentLogin()};
 const keep=(u,p)=>{const all=saved();Object.values(all).forEach(r=>{if(r.u===u)r.p=p});localStorage.setItem(FP,JSON.stringify(all))};
 document.querySelector('[onclick="studentLogin()"]').after(
  button('Login with face',async()=>{const r=await byFace();if(r)await enter(r.username,r.password)}),
  button('Login with fingerprint',async()=>{const r=await finger('student');await enter(r.u,r.p)}),
  button('Set up fingerprint',async()=>{const u=user.value.trim(),p=pass.value.trim();
   if(!u||!p||!(await post({action:'ping',auth:{u,p}})).ok)throw new Error('Type your correct username and password first.');
   if(confirm('Is this your own phone? Press Cancel on a school or shared computer.'))await addFinger({role:'student',u,p},u)}),
  button('Change password (face + fingerprint)',async()=>{
   const mineFp=await finger('student');user.value=mineFp.u;const r=await byFace();if(!r)return;
   const pw=newPassword(p=>/^\d{6}$/.test(p)&&p!=='123456','6 digits, not 123456');if(!pw)return;
   const done=await post({action:'changePassword',auth:{u:r.username,p:r.password},newPassword:pw,hint:''});
   if(!done.ok)throw new Error('Password was not changed. Choose a different one.');
   keep(r.username,pw);pass.value='';alert('Password changed.')}));
}
load().catch(()=>{}); // download the models before the first scan
})();
