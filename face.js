(()=>{
const LIB='https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/';
let ready;
const load=()=>ready||(ready=new Promise((ok,no)=>{const s=document.createElement('script');s.src=LIB+'dist/face-api.js';s.onload=ok;s.onerror=no;document.head.append(s)})
 .then(()=>Promise.all(['tinyFaceDetector','faceLandmark68Net','faceRecognitionNet'].map(n=>faceapi.nets[n].loadFromUri(LIB+'model/'))))
 .catch(e=>{ready=null;throw new Error('Face system could not load. Check the internet.')}));
const read=img=>faceapi.detectAllFaces(img,new faceapi.TinyFaceDetectorOptions({inputSize:416})).withFaceLandmarks().withFaceDescriptors();
const el=(t,p={},...k)=>{const e=Object.assign(document.createElement(t),p);e.append(...k);return e};

/* camera window: returns a face descriptor, or a photo file when photo=true */
async function camera(photo){
 const v=el('video',{autoplay:true,muted:true,playsInline:true}),msg=el('p',{textContent:'Starting camera…'}),stop=el('button',{type:'button',textContent:'Cancel'});
 v.style.cssText='width:min(360px,85vw);border-radius:8px';
 const box=el('div',{},v,msg,stop);box.style.cssText='position:fixed;inset:0;z-index:99999;background:#0b2a7af2;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center';
 document.body.append(box);let open=true,stream;stop.onclick=()=>open=false;
 try{
  stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user'}});v.srcObject=stream;await v.play();
  if(photo){msg.textContent='Look at the camera.';const b=el('button',{type:'button',textContent:'Take photo'});box.insertBefore(b,stop);
   await new Promise(r=>{b.onclick=r;stop.onclick=()=>{open=false;r()}});if(!open)return null;
   const c=el('canvas',{width:v.videoWidth,height:v.videoHeight});c.getContext('2d').drawImage(v,0,0);
   const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.9));return new File([blob],'camera.jpg',{type:'image/jpeg'})}
  await load();let front=null,turn0=0;const end=Date.now()+25000;
  while(open&&Date.now()<end){
   const f=await read(v);
   if(f.length!==1){msg.textContent=f.length?'Only one person in front of the camera.':'Put your face in the picture.'}
   else{const p=f[0].landmarks.positions,turn=(p[30].x-p[0].x)/(p[16].x-p[0].x);
    if(!front){if(turn>.4&&turn<.6){front=f[0].descriptor;turn0=turn}else msg.textContent='Look straight at the camera.'}
    else if(Math.abs(turn-turn0)>.13)return Array.from(front);
    else msg.textContent='Now turn your head slowly to one side.'}
   await new Promise(r=>setTimeout(r,120))}
  if(open)throw new Error('Face check timed out. Try again in good light.');return null
 }finally{stream?.getTracks().forEach(t=>t.stop());box.remove()}
}
const button=(text,fn)=>el('button',{type:'button',textContent:text,onclick:async()=>{try{await fn()}catch(e){alert(e.message)}}});

/* ---------- admin page ---------- */
async function enroll(){
 await load();let done=0;const bad=[];
 for(const s of students){
  if(!s.photoId||String(s.photoId).startsWith('STU_CAM_')){delete s.face;delete s.faceOf;continue}
  if(s.face&&s.faceOf===s.photoId)continue;
  const src=await loadPhotoFromDB(s.photoId);const img=new Image();
  let f=[];if(src){img.src=src;await img.decode();f=await read(img)}
  if(f.length===1){s.face=Array.from(f[0].descriptor,n=>+n.toFixed(5));s.faceOf=s.photoId;done++}
  else{delete s.face;delete s.faceOf;bad.push(s.username)}
 }
 saveStudents();return{done,bad}
}
async function identify(){
 await enroll();const d=await camera();if(!d)return;
 const m=students.filter(s=>s.face&&s.active!==false).map(s=>({s,x:faceapi.euclideanDistance(d,s.face)})).sort((a,b)=>a.x-b.x);
 if(!m[0]||m[0].x>.5||(m[1]&&m[1].x-m[0].x<.05))return alert('Not recognized. Check this student ID card by hand.');
 const s=m[0].s,close=button('Close',()=>card.remove());
 const card=el('div',{},el('img',{src:await loadPhotoFromDB(s.photoId),width:140}),el('h2',{textContent:[s.first,s.father,s.grand].join(' ')}),
  el('p',{textContent:'ID: '+s.username}),el('p',{textContent:'Grade '+s.grade+', section '+s.section+', roll '+s.roll}),close);
 card.style.cssText='position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:99999;background:#fff;color:#0b2a7a;border:4px solid #0b2a7a;border-radius:10px;padding:20px;text-align:center';
 document.body.append(card)
}
const photoInput=document.getElementById('stuPhoto');
if(photoInput)photoInput.after(
 button('Capture with camera',async()=>{const f=await camera(true);if(f){const t=new DataTransfer();t.items.add(f);photoInput.files=t.files}}),
 button('Update face data',async()=>{const r=await enroll();alert(r.done+' faces added.'+(r.bad.length?' Retake the photo for: '+r.bad.join(', '):''))}),
 button('Identify student by face',identify));

/* ---------- student page ---------- */
const user=document.getElementById('loginUser');
async function send(action){
 const username=user.value.trim();if(!username)throw new Error('Type your username first.');
 const face=await camera();if(!face)return null;
 const r=await(await fetch(getExamCloudUrl(),{method:'POST',body:JSON.stringify({action,username,face})})).json();
 if(!r.ok)throw new Error({face:'Face does not match this username.',wait:'Too many tries. Wait 10 minutes.'}[r.error]||'Could not check your face. Ask your teacher.');
 return r
}
if(user)document.querySelector('[onclick="studentLogin()"]').after(
 button('Login with face',async()=>{const r=await send('faceLogin');if(r){document.getElementById('loginPass').value=r.password;await studentLogin()}}));
})();
