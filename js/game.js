/* Máy Ảnh Bị Nguyền — Ký Túc Xá 404: toàn bộ logic game (FPS, LCD digicam, FLASH/IR,
   chụp dị thường, album Playback, thực thể rình rập, pin, jumpscare).
   Chạy sau js/vendor/three.min.js, dùng biến toàn cục THREE. */
"use strict";
    /* =====================================================================
       MÁY ẢNH BỊ NGUYỀN — KÝ TÚC XÁ 404
       Game kinh dị FPS phong cách Cursed Digicam / found footage.
       Kiến trúc (để dễ mở rộng thêm màn / thực thể mới):
         CONFIG      — hằng số cân bằng game
         AudioSys    — âm thanh tổng hợp bằng Web Audio API
         Textures    — texture vẽ bằng canvas (không cần file ngoài)
         World       — dựng map, tường + hộp va chạm AABB
         Anomalies   — danh sách dị thường (thêm mục mới vào mảng ANOMALY_DEFS)
         Stalker     — thực thể rình rập kiểu "weeping angel"
         Input       — bàn phím / chuột / cảm ứng
         Camera/Photo— chụp ảnh, album, ảnh tự biến đổi
         Game loop   — cập nhật trạng thái mỗi khung hình
       ===================================================================== */

    /* ================= CONFIG ================= */
    const CONFIG = {
      anomaliesNeeded: 8,
      batteryMax: 100,
      flashCost: 4,          // % pin mỗi cú flash
      irDrainPerSec: 0.9,    // % pin mỗi giây ở chế độ IR
      photoProcessMs: 900,   // độ trễ "xử lý ảnh" kiểu máy cũ
      captureRange: 19,      // tầm chụp hiệu quả (m)
      captureCone: 0.46,     // nửa khung AF theo NDC
      diff: {
        normal:    { stalkerSpeed: 1.55, cursePerShot: 7,  label: "Thường" },
        nightmare: { stalkerSpeed: 2.35, cursePerShot: 12, label: "Ác mộng" }
      }
    };
    const settings = { diff: "normal", flash: "full", muted: false };

    /* ================= TRẠNG THÁI GAME ================= */
    const G = {
      state: "title",            // title | playing | gallery | note | over | win
      raised: false,             // đang giơ máy
      ir: false,                 // chế độ IR
      battery: CONFIG.batteryMax,
      shots: 0,                  // tổng số ảnh đã chụp
      captured: 0,               // dị thường đã bắt
      curse: 0,                  // mức nguyền 0..100 (nhiễu, nguy hiểm)
      startTime: 0, elapsed: 0,
      processing: false,
      photos: [],                // {img, name, time, anomaly, mutated, canvas}
      mutatedDone: false,
      exitOpen: false,
      dead: false
    };
    /* Số hiệu ván chơi — tăng mỗi lần chơi lại, dùng để hủy các setTimeout còn treo của ván cũ */
    let gameRun = 0;
    const $ = id => document.getElementById(id);
    const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
    const rand = (a,b)=>a+Math.random()*(b-a);

    /* ================= AUDIO (Web Audio, tổng hợp 100%) ================= */
    const AudioSys = {
      ctx:null, master:null, noiseGain:null, started:false,
      init(){
        if(this.started) return;
        const AC = window.AudioContext || window.webkitAudioContext;
        if(!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain(); this.master.gain.value = 0.9;
        this.master.connect(this.ctx.destination);
        this.started = true;
        this.startAmbience();
      },
      resume(){ if(this.ctx && this.ctx.state==="suspended") this.ctx.resume(); },
      setMuted(m){ if(this.master) this.master.gain.value = m?0:0.9; },
      /* Tiếng rè điện tử nền — gain tăng theo mức nguy hiểm */
      startAmbience(){
        const c=this.ctx, len=2*c.sampleRate, buf=c.createBuffer(1,len,c.sampleRate), d=buf.getChannelData(0);
        let last=0; for(let i=0;i<len;i++){ const w=Math.random()*2-1; last=(last+0.02*w)/1.02; d[i]=last*3.2; }
        const src=c.createBufferSource(); src.buffer=buf; src.loop=true;
        const f=c.createBiquadFilter(); f.type="lowpass"; f.frequency.value=420;
        this.noiseGain=c.createGain(); this.noiseGain.gain.value=0.05;
        src.connect(f); f.connect(this.noiseGain); this.noiseGain.connect(this.master); src.start();
        /* Tiếng ù điện 50Hz rất khẽ */
        const hum=c.createOscillator(); hum.type="sine"; hum.frequency.value=50;
        const hg=c.createGain(); hg.gain.value=0.006; hum.connect(hg); hg.connect(this.master); hum.start();
      },
      blip(freq,dur,type,vol,when=0){
        if(!this.ctx) return; const c=this.ctx,t=c.currentTime+when;
        const o=c.createOscillator(),g=c.createGain(); o.type=type||"square"; o.frequency.value=freq;
        g.gain.setValueAtTime(vol||0.08,t); g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
        o.connect(g); g.connect(this.master); o.start(t); o.stop(t+dur+0.02);
      },
      noiseBurst(dur,vol,freq,when=0){
        if(!this.ctx) return; const c=this.ctx,t=c.currentTime+when;
        const len=Math.ceil(c.sampleRate*dur), buf=c.createBuffer(1,len,c.sampleRate), d=buf.getChannelData(0);
        for(let i=0;i<len;i++) d[i]=(Math.random()*2-1)*(1-i/len);
        const s=c.createBufferSource(); s.buffer=buf;
        const f=c.createBiquadFilter(); f.type="bandpass"; f.frequency.value=freq||1200; f.Q.value=0.8;
        const g=c.createGain(); g.gain.value=vol||0.3;
        s.connect(f); f.connect(g); g.connect(this.master); s.start(t);
      },
      shutter(){ this.noiseBurst(0.05,0.5,2600); this.blip(180,0.05,"square",0.2,0.045); this.noiseBurst(0.07,0.4,1500,0.07); },
      processWhir(){ this.blip(660,0.09,"square",0.05); this.blip(520,0.09,"square",0.05,0.14); },
      beep(ok){ this.blip(ok?1180:220, ok?0.12:0.25, "sine", 0.09); },
      soul(){ /* tiếng "hút hồn" khi bắt được dị thường */
        if(!this.ctx) return; const c=this.ctx,t=c.currentTime;
        const o=c.createOscillator(),g=c.createGain(); o.type="sine";
        o.frequency.setValueAtTime(880,t); o.frequency.exponentialRampToValueAtTime(90,t+0.85);
        g.gain.setValueAtTime(0.16,t); g.gain.exponentialRampToValueAtTime(0.0001,t+0.9);
        o.connect(g); g.connect(this.master); o.start(t); o.stop(t+0.95);
        this.noiseBurst(0.5,0.1,3000);
      },
      whisper(){ this.noiseBurst(0.7,0.13,1800); this.noiseBurst(0.4,0.09,2400,0.25); },
      footstep(run){ this.noiseBurst(0.07, run?0.20:0.12, 300+Math.random()*120); },
      pickup(){ this.blip(740,0.09,"sine",0.1); this.blip(1100,0.12,"sine",0.1,0.08); },
      heart(){
        if(!this.ctx) return; const c=this.ctx,t=c.currentTime;
        [0,0.16].forEach((off,i)=>{
          const o=c.createOscillator(),g=c.createGain(); o.type="sine"; o.frequency.value=i?46:58;
          g.gain.setValueAtTime(0.0001,t+off); g.gain.exponentialRampToValueAtTime(i?0.35:0.5,t+off+0.03);
          g.gain.exponentialRampToValueAtTime(0.0001,t+off+0.22);
          o.connect(g); g.connect(this.master); o.start(t+off); o.stop(t+off+0.3);
        });
      },
      stinger(){
        if(!this.ctx) return; [110,116.5,220,233].forEach(f=>this.blip(f,1.1,"sawtooth",0.07));
        this.noiseBurst(0.9,0.4,900);
      },
      scare(){
        if(!this.ctx) return; this.noiseBurst(1.2,0.85,700); [98,196,392,783].forEach(f=>this.blip(f,1.0,"sawtooth",0.16));
        this.blip(1244,0.7,"square",0.1,0.05);
      }
    };

    /* ================= TEXTURE VẼ BẰNG CANVAS ================= */
    function makeTex(w,h,draw,repX,repY){
      const cv=document.createElement("canvas"); cv.width=w; cv.height=h;
      draw(cv.getContext("2d"),w,h);
      const t=new THREE.CanvasTexture(cv);
      if(repX){ t.wrapS=t.wrapT=THREE.RepeatWrapping; t.repeat.set(repX,repY||1); }
      return t;
    }
    const TEX = {};
    function buildTextures(){
      TEX.wall = makeTex(256,256,(g,w,h)=>{
        g.fillStyle="#4a463e"; g.fillRect(0,0,w,h);
        for(let i=0;i<2600;i++){ g.fillStyle=`rgba(${Math.random()<.5?0:255},${Math.random()<.5?0:240},200,${Math.random()*0.05})`; g.fillRect(Math.random()*w,Math.random()*h,2,2); }
        for(let i=0;i<9;i++){ const x=Math.random()*w; const gr=g.createLinearGradient(x,0,x+26,0); gr.addColorStop(0,"rgba(20,18,12,0)"); gr.addColorStop(.5,"rgba(20,18,12,.4)"); gr.addColorStop(1,"rgba(20,18,12,0)"); g.fillStyle=gr; g.fillRect(x,Math.random()*60,26,h); }
        g.fillStyle="#2e2b25"; g.fillRect(0,h-26,w,26); g.fillStyle="#5d584c"; g.fillRect(0,h-30,w,4);
      },3,1);
      TEX.floor = makeTex(256,256,(g,w,h)=>{
        g.fillStyle="#33322f"; g.fillRect(0,0,w,h);
        g.strokeStyle="#1c1b19"; g.lineWidth=3; g.strokeRect(0,0,w,h); g.beginPath(); g.moveTo(w/2,0); g.lineTo(w/2,h); g.moveTo(0,h/2); g.lineTo(w,h/2); g.stroke();
        for(let i=0;i<1500;i++){ g.fillStyle=`rgba(0,0,0,${Math.random()*0.16})`; g.fillRect(Math.random()*w,Math.random()*h,3,3); }
      },8,8);
      TEX.door = makeTex(128,256,(g,w,h)=>{
        g.fillStyle="#4d3a28"; g.fillRect(0,0,w,h);
        g.strokeStyle="#2c2013"; g.lineWidth=5; g.strokeRect(12,14,w-24,h*0.42); g.strokeRect(12,h*0.55,w-24,h*0.36);
        g.fillStyle="#191510"; g.fillRect(w/2-16,26,32,20);
        g.fillStyle="#c8b98a"; g.font="bold 15px monospace"; g.textAlign="center"; g.fillText("404",w/2,41);
        g.fillStyle="#8f8574"; g.beginPath(); g.arc(w-20,h/2,5,0,7); g.fill();
      });
      TEX.poster = makeTex(128,170,(g,w,h)=>{
        g.fillStyle="#7a7466"; g.fillRect(0,0,w,h); g.fillStyle="#5d574c"; g.fillRect(0,0,w,26);
        g.fillStyle="#2c2a24"; g.font="bold 13px sans-serif"; g.textAlign="center";
        g.fillText("NỘI QUY",w/2,52); g.fillText("KÝ TÚC XÁ",w/2,72);
        g.font="10px sans-serif"; g.fillText("1. Tắt đèn sau 23h",w/2,102); g.fillText("2. Không chụp ảnh",w/2,120); g.fillText("ở hành lang",w/2,134); g.fillText("3. Nghe tiếng gõ,",w/2,152); g.fillText("đừng mở cửa.",w/2,166);
        g.fillStyle="rgba(90,20,20,.55)"; g.beginPath(); g.arc(96,140,17,0,7); g.fill();
      });
      /* Khuôn mặt ma dùng cho linh hồn + jumpscare */
      TEX.face = makeTex(256,256,(g,w,h)=>{
        g.clearRect(0,0,w,h);
        const gr=g.createRadialGradient(128,120,10,128,128,120); gr.addColorStop(0,"rgba(226,224,214,.97)"); gr.addColorStop(.75,"rgba(190,188,176,.92)"); gr.addColorStop(1,"rgba(160,158,148,0)");
        g.fillStyle=gr; g.beginPath(); g.ellipse(128,128,74,96,0,0,7); g.fill();
        g.fillStyle="#060606";
        g.beginPath(); g.ellipse(100,112,11,17,0,0,7); g.fill();
        g.beginPath(); g.ellipse(156,112,11,17,0,0,7); g.fill();
        g.beginPath(); g.ellipse(128,178,15,30,0,0,7); g.fill(); /* miệng há dài */
        g.strokeStyle="rgba(40,38,34,.6)"; g.lineWidth=2;
        g.beginPath(); g.moveTo(84,84); g.lineTo(112,128); g.stroke();
        g.beginPath(); g.moveTo(172,80); g.lineTo(146,124); g.stroke();
      });
      TEX.body = makeTex(128,256,(g,w,h)=>{
        g.clearRect(0,0,w,h);
        const gr=g.createLinearGradient(0,0,0,h); gr.addColorStop(0,"rgba(16,16,20,.96)"); gr.addColorStop(1,"rgba(8,8,10,.88)");
        g.fillStyle=gr; g.beginPath(); g.moveTo(44,10); g.lineTo(84,10); g.lineTo(102,h); g.lineTo(26,h); g.closePath(); g.fill();
        g.fillStyle="rgba(10,10,12,.95)"; g.fillRect(14,26,12,h-40); g.fillRect(102,26,12,h-40); /* tay dài */
      });
      TEX.footprints = makeTex(256,256,(g,w,h)=>{
        g.clearRect(0,0,w,h); g.fillStyle="rgba(12,10,8,.88)";
        for(let i=0;i<6;i++){ const y=18+i*40, x=i%2? 96:132;
          g.beginPath(); g.ellipse(x,y,10,17,i%2?0.25:-0.25,0,7); g.fill();
          g.beginPath(); g.ellipse(x+(i%2?4:-4),y+16,8,6,0,0,7); g.fill(); }
      });
    }
    function writingTex(text){
      return makeTex(512,160,(g,w,h)=>{
        g.clearRect(0,0,w,h); g.fillStyle="rgba(112,16,16,.92)";
        g.font="bold 54px 'Segoe Print','Comic Sans MS',cursive"; g.textAlign="center";
        g.save(); g.translate(w/2,h/2); g.rotate(-0.02); g.fillText(text,0,18); g.restore();
        g.strokeStyle="rgba(112,16,16,.7)"; g.lineWidth=4;
        for(let i=0;i<4;i++){ const x=90+i*110; g.beginPath(); g.moveTo(x,h-24); g.lineTo(x+5,h-6+Math.random()*8); g.stroke(); }
      });
    }

    /* ================= DỰNG THẾ GIỚI 3D ================= */
    let scene, camera, renderer, clock;
    const colliders = [];   // {minX,maxX,minZ,maxZ}
    const flickerLights = [];
    let exitDoorMesh, exitLightMesh, exitZone = { x:0, z:-28.6 };

    function addBox(x,y,z,w,h,d,mat,opts={}){
      const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);
      m.position.set(x,y,z); scene.add(m);
      if(opts.collide) colliders.push({minX:x-w/2,maxX:x+w/2,minZ:z-d/2,maxZ:z+d/2});
      return m;
    }
    function addWallSeg(x,z,w,d,mat){ return addBox(x,1.6,z,w,3.2,d,mat,{collide:true}); }

    function buildWorld(){
      scene = new THREE.Scene();
      scene.background = new THREE.Color(0x030308);
      scene.fog = new THREE.FogExp2(0x030308, 0.048);
      camera = new THREE.PerspectiveCamera(71, innerWidth/innerHeight, 0.08, 80);
      renderer = new THREE.WebGLRenderer({ antialias:true, preserveDrawingBuffer:true, powerPreference:"high-performance" });
      renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));
      renderer.setSize(innerWidth,innerHeight);
      $("stage").appendChild(renderer.domElement);
      clock = new THREE.Clock();
      buildTextures();

      const wallMat = new THREE.MeshLambertMaterial({ map:TEX.wall });
      const floorMat = new THREE.MeshLambertMaterial({ map:TEX.floor });
      const darkMat = new THREE.MeshLambertMaterial({ color:0x23211d });
      const woodMat = new THREE.MeshLambertMaterial({ color:0x4a3826 });
      const doorMat = new THREE.MeshLambertMaterial({ map:TEX.door });

      /* Sàn + trần toàn khu: hành lang x[-2.2,2.2], phòng x tới ±10.4, z[-30,30] */
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(21,61), floorMat);
      floor.rotation.x=-Math.PI/2; floor.position.set(0,0,0); scene.add(floor);
      const ceil = new THREE.Mesh(new THREE.PlaneGeometry(21,61), darkMat);
      ceil.rotation.x=Math.PI/2; ceil.position.set(0,3.2,0); scene.add(ceil);

      /* Tường ngoài bao quanh */
      addWallSeg(0,-30.4,21,0.5,wallMat); addWallSeg(0,30.4,21,0.5,wallMat);
      addWallSeg(-10.6,0,0.5,61,wallMat); addWallSeg(10.6,0,0.5,61,wallMat);
      /* Tường hành lang: chừa cửa phòng rộng 1.3m tại z của từng phòng */
      const doorZ = [-22,-10,2,14,25];
      [-2.35,2.35].forEach(x=>{
        let edges=[-30]; doorZ.forEach(z=>{ edges.push(z-0.65, z+0.65); }); edges.push(30);
        for(let i=0;i<edges.length;i+=2){
          const a=edges[i], b=edges[i+1], len=b-a; if(len<=0.1) continue;
          addWallSeg(x,(a+b)/2,0.3,len,wallMat);
        }
        doorZ.forEach(z=>{ /* thanh ngang trên cửa */
          const lintel=addBox(x,2.85,z,0.3,0.7,1.3,wallMat,{}); });
      });
      /* Vách ngăn phòng (mỗi bên 4 phòng) + cửa phòng */
      [-16,-4,8,20].forEach(z=>{ addWallSeg(-6.4,z,8.4,0.3,wallMat); addWallSeg(6.4,z,8.4,0.3,wallMat); });
      doorZ.forEach((z,i)=>{
        const side = i%2===0 ? -1 : 1; /* cửa mở luân phiên 2 phía cho đỡ đơn điệu... thực tế cửa nằm trên tường hành lang */
        const d = new THREE.Mesh(new THREE.BoxGeometry(0.12,2.6,1.24), doorMat);
        d.position.set(side*2.35, 1.3, z); d.rotation.y = side>0?0.5:-0.5; scene.add(d);
      });
      /* Áp phích nội quy trên tường hành lang */
      [[-2.18,-16,Math.PI/2],[2.18,-4,-Math.PI/2],[-2.18,8,Math.PI/2],[2.18,20,-Math.PI/2]].forEach(p=>{
        const m=new THREE.Mesh(new THREE.PlaneGeometry(0.85,1.13), new THREE.MeshLambertMaterial({map:TEX.poster}));
        m.position.set(p[0],1.7,p[1]); m.rotation.y=p[2]; scene.add(m);
      });
      /* Đồ đạc: giường, tủ, bàn trong phòng + thùng ở hành lang */
      const bedMat=new THREE.MeshLambertMaterial({color:0x3d4148});
      const cabMat=new THREE.MeshLambertMaterial({color:0x54432e});
      [[-8,-24],[-8,-12],[8,-18],[-8,0],[8,6],[-8,12],[8,24],[-8,24]].forEach(p=>{
        addBox(p[0],0.35,p[1],1.1,0.7,2.2,bedMat,{collide:true});
        addBox(p[0]+(p[0]<0?1.9:-1.9),1.0,p[1]+0.6,0.9,2.0,0.55,cabMat,{collide:true});
      });
      [[-6,-6],[6,-24],[-6,18],[5,10]].forEach(p=> addBox(p[0],0.5,p[1],1.1,1.0,0.8,woodMat,{collide:true}));
      [[-1.5,-18],[1.6,6],[-1.6,18]].forEach(p=> addBox(p[0],0.45,p[1],0.8,0.9,0.8,woodMat,{collide:true}));

      /* Ánh sáng: môi trường rất tối + đèn pin của người chơi + đèn hành lang chập chờn */
      scene.add(new THREE.AmbientLight(0x2a2e3d, 0.68));
      playerLight = new THREE.SpotLight(0xffeec9, 1.1, 24, 0.62, 0.55, 1.1);
      scene.add(playerLight); scene.add(playerLight.target);
      [[-14],[0],[14]].forEach(([z],i)=>{
        const pt=new THREE.PointLight(0xbfd0ff, 0.5, 11, 1.6); pt.position.set(0,2.9,z); scene.add(pt);
        const bulb=new THREE.Mesh(new THREE.BoxGeometry(0.5,0.07,0.22), new THREE.MeshBasicMaterial({color:0x9fb4d8}));
        bulb.position.set(0,3.16,z); scene.add(bulb);
        flickerLights.push({light:pt, bulb, seed:i*7.3, base:0.5});
      });
      flashLight = new THREE.PointLight(0xffffff, 0, 26, 1.2); scene.add(flashLight);

      /* Cửa thoát cuối hành lang Bắc + đèn báo */
      exitDoorMesh = addBox(0,1.4,-30.1,2.0,2.8,0.25,new THREE.MeshLambertMaterial({color:0x27313a}),{});
      const sign=new THREE.Mesh(new THREE.PlaneGeometry(1.1,0.34), new THREE.MeshBasicMaterial({color:0x3a0d0d}));
      sign.position.set(0,3.0,-29.95); scene.add(sign); exitLightMesh=sign;
      const signTex = makeTex(256,80,(g,w,h)=>{ g.fillStyle="#12060a"; g.fillRect(0,0,w,h); g.fillStyle="#ff5147"; g.font="bold 44px monospace"; g.textAlign="center"; g.fillText("EXIT →",w/2,56); });
      sign.material.map=signTex; sign.material.color.set(0xffffff);
    }
    let playerLight, flashLight;

    /* ================= DỊ THƯỜNG (ANOMALIES) =================
       Thêm dị thường mới: thêm 1 mục vào ANOMALY_DEFS.
       type "ghost"   — chỉ thấy khi giơ máy (FLASH hay IR đều được)
       type "writing" — chỉ thấy + chụp được ở chế độ IR
       type "prints"  — dấu chân, chỉ thấy + chụp được ở chế độ IR      */
    const ANOMALY_DEFS = [
      { type:"ghost",   x:-8.6, z:-25.5, name:"Người đứng bên giường — Phòng 401" },
      { type:"writing", x:-10.32, z:-10, ry: Math.PI/2, text:"ĐỪNG NHÌN LẠI", name:"Chữ máu trên tường — Phòng 402" },
      { type:"ghost",   x: 0.4, z:-3.5,  name:"Bóng giữa hành lang" },
      { type:"prints",  x: 6.2, z: 13.2, name:"Dấu chân ướt — Phòng 405" },
      { type:"ghost",   x: 9.2, z: 18.6, name:"Kẻ ngồi trong góc tủ — Phòng 405" },
      { type:"writing", x: 2.18, z: 7.6, ry:-Math.PI/2, text:"NÓ GHÉT ÁNH SÁNG", name:"Chữ nguệch ngoạc — Hành lang" },
      { type:"ghost",   x:-5.8, z: 4.6,  y:0.55, name:"Đứa trẻ ngồi trên giường — Phòng 403" },
      { type:"ghost",   x: 0.0, z:-27.2, name:"Người gác cửa thoát" }
    ];
    const anomalies = [];
    function buildAnomalies(){
      ANOMALY_DEFS.forEach((def,i)=>{
        let obj;
        if(def.type==="ghost"){
          obj = new THREE.Group();
          const body = new THREE.Mesh(new THREE.PlaneGeometry(0.95,1.9), new THREE.MeshBasicMaterial({ map:TEX.body, transparent:true, depthWrite:false }));
          body.position.y = 1.0;
          const face = new THREE.Mesh(new THREE.PlaneGeometry(0.52,0.52), new THREE.MeshBasicMaterial({ map:TEX.face, transparent:true, depthWrite:false }));
          face.position.set(0,1.78,0.02);
          obj.add(body); obj.add(face);
          obj.position.set(def.x, def.y||0, def.z);
        } else if(def.type==="writing"){
          obj = new THREE.Mesh(new THREE.PlaneGeometry(2.5,0.78),
            new THREE.MeshBasicMaterial({ map:writingTex(def.text), transparent:true, depthWrite:false }));
          obj.position.set(def.x, 1.75, def.z); obj.rotation.y = def.ry;
        } else { /* prints */
          obj = new THREE.Mesh(new THREE.PlaneGeometry(1.5,2.6),
            new THREE.MeshBasicMaterial({ map:TEX.footprints, transparent:true, depthWrite:false }));
          obj.rotation.x = -Math.PI/2; obj.rotation.z = 0.4;
          obj.position.set(def.x, 0.02, def.z);
        }
        obj.visible = false; scene.add(obj);
        anomalies.push({ def, obj, captured:false, idx:i });
      });
    }
    function anomalyVisibleNow(a){
      if(a.captured || !G.raised) return false;
      if(a.def.type==="ghost") return true;
      return G.ir; /* writing + prints chỉ hiện ở IR */
    }

    /* ================= THỰC THỂ RÌNH RẬP (STALKER) ================= */
    const stalker = { obj:null, active:false, dist:999, banishCd:0, touchCd:0 };
    function buildStalker(){
      const grp = new THREE.Group();
      const body = new THREE.Mesh(new THREE.PlaneGeometry(1.25,2.6), new THREE.MeshBasicMaterial({ map:TEX.body, transparent:true, depthWrite:false, color:0x777788 }));
      body.position.y = 1.32;
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.66,0.66), new THREE.MeshBasicMaterial({ map:TEX.face, transparent:true, depthWrite:false }));
      face.position.set(0,2.42,0.02);
      grp.add(body); grp.add(face); grp.visible=false; scene.add(grp);
      stalker.obj = grp;
      /* Mặt jumpscare toàn màn hình vẽ bằng canvas riêng, nét hơn */
      const cv=document.createElement("canvas"); cv.width=cv.height=512; const g=cv.getContext("2d");
      const gr=g.createRadialGradient(256,240,20,256,256,250); gr.addColorStop(0,"#e6e4d8"); gr.addColorStop(.7,"#b9b7aa"); gr.addColorStop(1,"#000");
      g.fillStyle="#000"; g.fillRect(0,0,512,512); g.fillStyle=gr; g.beginPath(); g.ellipse(256,256,150,195,0,0,7); g.fill();
      g.fillStyle="#000";
      g.beginPath(); g.ellipse(200,225,23,36,0,0,7); g.fill();
      g.beginPath(); g.ellipse(312,225,23,36,0,0,7); g.fill();
      g.beginPath(); g.ellipse(256,368,32,64,0,0,7); g.fill();
      g.strokeStyle="rgba(30,28,26,.75)"; g.lineWidth=4;
      for(let i=0;i<7;i++){ g.beginPath(); const x=140+Math.random()*230; g.moveTo(x,80); g.lineTo(x+rand(-24,24),200+Math.random()*160); g.stroke(); }
      $("scareFace").src = cv.toDataURL("image/png");
    }
    function spawnStalker(){
      if(stalker.active) return;
      stalker.active = true; stalker.obj.visible = true;
      const spots=[[0,-14],[-6,-20],[6,16],[0,20],[-7,8]];
      const s=spots[Math.floor(Math.random()*spots.length)];
      stalker.obj.position.set(s[0],0,s[1]);
      AudioSys.whisper();
      toast("Có thứ gì đó vừa xuất hiện trong khu ký túc xá…", "bad", 2600);
    }

    /* ================= PIN DỰ PHÒNG + GHI CHÚ ================= */
    const pickups = [], notes = [];
    const NOTE_DEFS = [
      { x:-1.8, z:-8.5, title:"GHI CHÚ — DÁN TRÊN TƯỜNG", body:"“Ngày thứ 3. Cái máy ảnh của thằng Tuấn lạ lắm. Nhìn qua ống kính thấy <b>một người đứng cuối hành lang</b>, bỏ máy xuống thì không có ai. Nó bảo chụp được 8 tấm là 'hết nợ'. Tôi không hiểu. Đêm nay nó không về phòng.”" },
      { x: 6.0, z:-13.0, title:"TRANG NHẬT KÝ — PHÒNG 402", body:"“Chữ trên tường chỉ đọc được khi bật <b>chế độ IR</b> (phím R). Dấu chân cũng vậy. Đừng lãng phí flash vào bóng tối — <b>mỗi cú flash làm nó giận thêm</b>. Pin dự phòng tôi giấu trong các phòng, tự tìm lấy.”" },
      { x:-6.2, z: 22.5, title:"MẢNH GIẤY NHÀU — PHÒNG 406", body:"“Nó chỉ di chuyển khi mày <b>không nhìn nó qua ống kính</b>. Giơ máy lên, nó đứng yên. Chụp flash thẳng vào mặt nó, nó lùi lại — nhưng đừng chụp bừa, pin không phải vô tận. Chụp đủ 8 dị thường rồi chạy ra <b>cửa EXIT cuối hành lang Bắc</b>. Đừng để nó chạm vào mày.”" }
    ];
    function buildInteractables(){
      const battMat = new THREE.MeshLambertMaterial({ color:0x2c7a2c, emissive:0x1d5c1d });
      [[-7.5,-9],[6.5,3.5],[-5,25.5],[1.7,-24]].forEach(p=>{
        const m=new THREE.Mesh(new THREE.BoxGeometry(0.16,0.3,0.08), battMat);
        m.position.set(p[0],0.65,p[1]); scene.add(m);
        const halo=new THREE.PointLight(0x51ff6a,0.5,2.6); halo.position.set(p[0],0.8,p[1]); scene.add(halo);
        pickups.push({ mesh:m, halo, x:p[0], z:p[1], taken:false });
      });
      NOTE_DEFS.forEach(n=>{
        const m=new THREE.Mesh(new THREE.PlaneGeometry(0.42,0.55),
          new THREE.MeshLambertMaterial({ color:0xd8d2bd, side:THREE.DoubleSide }));
        m.position.set(n.x,1.05,n.z); m.rotation.y = n.x<0? 0.6 : -0.6; m.rotation.z=0.06;
        scene.add(m); notes.push({ mesh:m, ...n, read:false });
      });
    }

    /* ================= NGƯỜI CHƠI + ĐIỀU KHIỂN ================= */
    const player = { x:0, z:26, yaw:0, pitch:0, vx:0, vz:0, bobT:0, stepT:0 };
    const keys = {};
    const look = { dx:0, dy:0 };
    const joyVec = { x:0, y:0, active:false };
    let pointerLocked = false, dragging = false, lastMX=0, lastMY=0;

    function collide(nx,nz){
      const r=0.34;
      for(const c of colliders){
        if(nx+r>c.minX && nx-r<c.maxX && nz+r>c.minZ && nz-r<c.maxZ){
          /* Đẩy ra theo trục xuyên ít nhất */
          const pl=nx+r-c.minX, pr=c.maxX-(nx-r), pt=nz+r-c.minZ, pb=c.maxZ-(nz-r);
          const m=Math.min(pl,pr,pt,pb);
          if(m===pl) nx=c.minX-r; else if(m===pr) nx=c.maxX+r; else if(m===pt) nz=c.minZ-r; else nz=c.maxZ+r;
        }
      }
      return [clamp(nx,-10.2,10.2), clamp(nz,-29.9,29.9)];
    }
    function updatePlayer(dt){
      let ix=0, iz=0;
      if(keys["KeyW"]||keys["ArrowUp"]) iz-=1;
      if(keys["KeyS"]||keys["ArrowDown"]) iz+=1;
      if(keys["KeyA"]||keys["ArrowLeft"]) ix-=1;
      if(keys["KeyD"]||keys["ArrowRight"]) ix+=1;
      if(joyVec.active){ ix+=joyVec.x; iz+=joyVec.y; }
      const len=Math.hypot(ix,iz); if(len>1){ ix/=len; iz/=len; }
      const run = (keys["ShiftLeft"]||keys["ShiftRight"]) && iz<0;
      const speed = G.raised ? 2.1 : (run?5.4:3.4);
      const sin=Math.sin(player.yaw), cos=Math.cos(player.yaw);
      const wx = (ix*cos - iz*sin), wz = (ix*sin + iz*cos);
      player.vx += (wx*speed - player.vx)*Math.min(1,dt*10);
      player.vz += (wz*speed - player.vz)*Math.min(1,dt*10);
      let nx=player.x+player.vx*dt, nz=player.z+player.vz*dt;
      [nx,nz]=collide(nx,nz); player.x=nx; player.z=nz;
      const moving=Math.hypot(player.vx,player.vz);
      if(moving>0.6){
        player.bobT += dt*moving*1.9; player.stepT += dt*moving*(run?0.62:0.5);
        if(player.stepT>2.4){ player.stepT=0; AudioSys.footstep(run); }
        if(run) G.curse = clamp(G.curse + dt*1.1, 0, 100); /* chạy gây ồn → nó chú ý */
      }
      player.yaw -= look.dx*0.0023; player.pitch = clamp(player.pitch - look.dy*0.0023, -1.35, 1.35);
      look.dx=0; look.dy=0;
      const bobY = Math.sin(player.bobT*2)*0.028*(moving>0.6?1:0);
      const sway = G.raised ? Math.sin(performance.now()*0.0011)*0.0035 : 0; /* rung tay + nhịp thở khi giơ máy */
      camera.position.set(player.x, 1.62+bobY, player.z);
      camera.rotation.order="YXZ";
      camera.rotation.set(player.pitch+sway, player.yaw, Math.sin(player.bobT)*0.0035);
      camera.fov += (((G.raised)?56:71) - camera.fov)*Math.min(1,dt*9); camera.updateProjectionMatrix();
      /* Đèn pin bám theo hướng nhìn */
      playerLight.position.copy(camera.position);
      const dir=new THREE.Vector3(0,0,-1).applyEuler(camera.rotation);
      playerLight.target.position.copy(camera.position).add(dir.multiplyScalar(6));
      playerLight.intensity = G.ir&&G.raised ? 0.25 : (G.raised?0.85:1.05);
    }

    /* ================= CHỤP ẢNH ================= */
    const shotCanvas=document.createElement("canvas"); shotCanvas.width=384; shotCanvas.height=216;
    function stampText(d){
      const p=n=>String(n).padStart(2,"0");
      return `2004/11/23  ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
    function gameClockDate(){
      const base=new Date(2004,10,23,23,47,0).getTime();
      return new Date(base + (performance.now()-G.startTime));
    }
    function takePhoto(){
      if(G.state!=="playing" || !G.raised || G.processing) return;
      if(G.battery < CONFIG.flashCost){
        AudioSys.beep(false); toast("PIN YẾU — KHÔNG NẠP ĐƯỢC FLASH. TÌM PIN DỰ PHÒNG (E).","bad",2400); return;
      }
      G.processing = true; G.shots++;
      G.battery = Math.max(0, G.battery - CONFIG.flashCost);
      G.curse = clamp(G.curse + CONFIG.diff[settings.diff].cursePerShot, 0, 100);
      AudioSys.shutter();
      /* Chớp flash: sáng trong 3D + vệt trắng trên màn hình */
      flashLight.position.copy(camera.position); flashLight.intensity = 3.4;
      const fx=$("flashFx");
      if(settings.flash==="full"){ fx.style.transition="none"; fx.style.opacity=0.92; requestAnimationFrame(()=>{ fx.style.transition="opacity .45s"; fx.style.opacity=0; }); }
      else { fx.style.transition="none"; fx.style.opacity=0.25; requestAnimationFrame(()=>{ fx.style.transition="opacity .3s"; fx.style.opacity=0; }); }
      /* Kiểm tra dị thường trong khung AF */
      let hit=null, hitDist=1e9;
      const v=new THREE.Vector3();
      anomalies.forEach(a=>{
        if(!anomalyVisibleNow(a)) return;
        v.set(a.def.x, (a.def.y||0)+1.1, a.def.z).project(camera);
        const d=camera.position.distanceTo(new THREE.Vector3(a.def.x,1,a.def.z));
        if(v.z<1 && Math.abs(v.x)<CONFIG.captureCone && Math.abs(v.y)<CONFIG.captureCone && d<CONFIG.captureRange && d<hitDist){ hit=a; hitDist=d; }
      });
      /* Flash trúng thực thể → nó lùi lại */
      let stalkerHit=false;
      if(stalker.active){
        v.copy(stalker.obj.position); v.y=1.4; v.project(camera);
        const d=camera.position.distanceTo(stalker.obj.position);
        if(v.z<1 && Math.abs(v.x)<0.6 && Math.abs(v.y)<0.6 && d<CONFIG.captureRange) stalkerHit=true;
      }
      /* Chụp lại khung hình làm ảnh thật */
      renderer.render(scene,camera);
      const sctx=shotCanvas.getContext("2d");
      sctx.drawImage(renderer.domElement,0,0,384,216);
      if(G.ir){ sctx.globalCompositeOperation="source-atop"; sctx.fillStyle="rgba(70,255,110,.28)"; sctx.fillRect(0,0,384,216); sctx.globalCompositeOperation="source-over"; }
      sctx.font="20px 'VT323',monospace"; sctx.fillStyle="#ff9a1f"; sctx.textAlign="right";
      sctx.fillText(stampText(gameClockDate()),378,206);
      const photo={ img:shotCanvas.toDataURL("image/jpeg",0.72), canvas:null,
        name:"DSC_"+String(1000+G.shots)+".JPG", time:stampText(gameClockDate()),
        anomaly: hit? hit.def.name : null, mutated:false };
      /* Giữ lại canvas riêng cho những tấm "trống" để sau này nó có thể tự biến đổi */
      if(!hit){ const c2=document.createElement("canvas"); c2.width=384; c2.height=216; c2.getContext("2d").drawImage(shotCanvas,0,0); photo.canvas=c2; }
      G.photos.push(photo);
      /* Màn hình "đang xử lý ảnh" kiểu máy cũ */
      $("procImg").src = photo.img;
      $("processing").classList.add("on"); AudioSys.processWhir();
      const runAtShot = gameRun;
      setTimeout(()=>{
        if(runAtShot!==gameRun) return; /* người chơi đã bắt đầu ván mới — bỏ qua kết quả ván cũ */
        $("processing").classList.remove("on"); G.processing=false;
        if(hit){
          hit.captured=true; hit.obj.visible=false; G.captured++;
          AudioSys.soul(); AudioSys.beep(true);
          toast("✔ BẮT ĐƯỢC DỊ THƯỜNG: "+hit.def.name+"  ("+G.captured+"/8)","good",3000);
          if(G.captured===3 && !stalker.active) spawnStalker();
          if(G.captured>=CONFIG.anomaliesNeeded && !G.exitOpen){
            G.exitOpen=true; exitLightMesh.material.color.set(0x1d5c1d);
            toast("ĐỦ 8 DỊ THƯỜNG! CỬA EXIT ĐÃ MỞ — CHẠY VỀ CUỐI HÀNH LANG PHÍA BẮC!","good",4200);
          }
          maybeMutatePhoto();
        } else if(stalkerHit){
          banishStalker(); toast("Flash làm nó lùi lại… nhưng nó giận hơn rồi.","bad",2400);
        } else {
          toast("Không có gì bất thường trong khung hình này.","",1700);
          if(G.captured>=2 && !stalker.active) spawnStalker();
        }
        updateHUD();
      }, CONFIG.photoProcessMs);
    }
    function banishStalker(){
      const away=new THREE.Vector3().subVectors(stalker.obj.position, camera.position).setY(0).normalize();
      stalker.obj.position.add(away.multiplyScalar(9));
      stalker.obj.position.x=clamp(stalker.obj.position.x,-9.5,9.5);
      stalker.obj.position.z=clamp(stalker.obj.position.z,-29,29);
      stalker.banishCd=2.5;
    }
    /* Một tấm ảnh "trống" tự biến đổi sau khi chụp đủ 3 dị thường */
    function maybeMutatePhoto(){
      if(G.mutatedDone || G.captured<3) return;
      const cands=G.photos.filter(p=>!p.anomaly && p.canvas && !p.mutated);
      if(!cands.length) return;
      G.mutatedDone=true;
      const p=cands[0];
      const runAtMutate=gameRun;
      setTimeout(()=>{
        if(runAtMutate!==gameRun || G.state!=="playing") return;
        const g=p.canvas.getContext("2d");
        const faceImg=new Image();
        faceImg.onload=()=>{ g.globalAlpha=0.85; g.drawImage(faceImg,120,18,150,180); g.globalAlpha=1; p.img=p.canvas.toDataURL("image/jpeg",0.72); p.mutated=true; };
        faceImg.src = TEX.face.image.toDataURL();
        AudioSys.whisper();
        toast("…Một tấm ảnh trong album vừa tự thay đổi. Mở Playback (Tab) mà xem.","bad",3600);
      }, 20000);
    }

    /* ================= CẬP NHẬT THỰC THỂ + NGUY HIỂM ================= */
    let heartT=0;
    function updateStalker(dt){
      if(!stalker.active){ stalker.dist=999; return; }
      const p=stalker.obj.position;
      const toPlayer=new THREE.Vector3(player.x-p.x,0,player.z-p.z);
      stalker.dist=toPlayer.length();
      /* Người chơi có đang nhìn nó qua ống kính không? */
      const fwd=new THREE.Vector3(0,0,-1).applyEuler(camera.rotation); fwd.y=0; fwd.normalize();
      const toStalker=toPlayer.clone().setY(0).normalize().multiplyScalar(-1); /* hướng từ người chơi → thực thể */
      const seen = G.raised && fwd.dot(toStalker)>0.55 && stalker.dist<24;
      stalker.obj.lookAt(player.x,0,player.z);
      stalker.banishCd=Math.max(0,stalker.banishCd-dt);
      if(!seen && stalker.banishCd<=0 && G.battery>0){
        const sp=CONFIG.diff[settings.diff].stalkerSpeed * (1 + G.curse/160);
        p.add(toPlayer.normalize().multiplyScalar(sp*dt));
        const [cx,cz]=[clamp(p.x,-9.8,9.8), clamp(p.z,-29.5,29.5)]; p.x=cx; p.z=cz;
      }
      /* Nhịp tim + rè điện theo khoảng cách */
      const danger = clamp(1 - stalker.dist/16, 0, 1);
      heartT-=dt;
      if(heartT<=0 && stalker.dist<15){ AudioSys.heart(); heartT = 1.15 - danger*0.62; }
      if(AudioSys.noiseGain) AudioSys.noiseGain.gain.value = 0.04 + G.curse*0.0009 + danger*0.13;
      $("dangerVig").style.opacity = (danger>0.25 && stalker.dist<9) ? String((danger-0.25)*1.1) : 0;
      /* Chạm vào người chơi → jumpscare */
      stalker.touchCd-=dt;
      if(stalker.dist<1.25 && stalker.touchCd<=0) gameOver("nó");
      /* Hết pin giữa bóng tối khi nó đang gần → nó vồ tới */
      if(G.battery<=0 && stalker.dist<7) gameOver("pin");
    }

    /* ================= TƯƠNG TÁC (E) ================= */
    let nearInteract=null;
    function checkInteract(){
      nearInteract=null;
      for(const pk of pickups){
        if(!pk.taken && Math.hypot(pk.x-player.x, pk.z-player.z)<1.7){ nearInteract={kind:"battery", ref:pk}; break; }
      }
      if(!nearInteract) for(const n of notes){
        if(Math.hypot(n.x-player.x, n.z-player.z)<1.8){ nearInteract={kind:"note", ref:n}; break; }
      }
      const el=$("interactPrompt");
      if(nearInteract && G.state==="playing"){
        el.style.display="block";
        el.textContent = nearInteract.kind==="battery" ? "E — Nhặt pin dự phòng (+45%)" : "E — Đọc ghi chú";
      } else el.style.display="none";
    }
    function doInteract(){
      if(!nearInteract || G.state!=="playing") return;
      if(nearInteract.kind==="battery"){
        const pk=nearInteract.ref; pk.taken=true; pk.mesh.visible=false; pk.halo.visible=false;
        G.battery=clamp(G.battery+45,0,100); AudioSys.pickup();
        toast("Đã nạp pin dự phòng. Pin: "+Math.round(G.battery)+"%","good",1800);
      } else {
        const n=nearInteract.ref; n.read=true;
        $("noteTitle").textContent=n.title; $("noteBody").innerHTML=n.body;
        openOverlay("note");
      }
      updateHUD();
    }

    /* ================= HUD / THÔNG BÁO ================= */
    let toastTimer=null;
    function toast(msg, cls, ms){
      const t=$("toast"); t.textContent=msg; t.className=cls||""; t.id="toast"; t.style.opacity=1;
      clearTimeout(toastTimer); toastTimer=setTimeout(()=>{ t.style.opacity=0; }, ms||2000);
    }
    function fmtTime(s){ return Math.floor(s/60)+":"+String(Math.floor(s%60)).padStart(2,"0"); }
    function updateHUD(){
      $("anomCount").textContent = G.captured+"/8";
      $("filmCount").textContent = "DSC "+String(G.shots).padStart(3,"0");
      const pct=Math.round(G.battery);
      $("battPct").textContent=pct+"%";
      const fill=$("battFill"); fill.style.width=pct+"%";
      fill.style.background = pct>50? "var(--lcd-green)" : pct>22? "var(--lcd-amber)" : "var(--lcd-red)";
      const mt=$("modeTag");
      mt.textContent = G.ir? "IR · NHÌN ĐÊM" : "FLASH AUTO";
      mt.className = G.ir? "ir":""; mt.id="modeTag";
    }
    function updateStamp(){ $("stamp").textContent = stampText(gameClockDate()).replace("  ","\u00A0\u00A0"); }

    /* ================= ALBUM ẢNH (PLAYBACK) ================= */
    function renderGallery(){
      const grid=$("galGrid"); grid.innerHTML="";
      $("galEmpty").style.display = G.photos.length? "none":"block";
      G.photos.slice().reverse().forEach(p=>{
        const b=document.createElement("button"); b.className="ph";
        const tag = p.mutated? '<span class="tagMut">⚠ ĐÃ THAY ĐỔI</span>' : p.anomaly? '<span class="tagAnom">DỊ THƯỜNG</span>' : '<span>—</span>';
        b.innerHTML=`<img src="${p.img}" alt="Ảnh ${p.name}"><div class="fn"><span>${p.name}</span>${tag}</div>`;
        b.addEventListener("click",()=>{
          $("galBig").src=p.img;
          $("galCap").textContent = p.name+" · "+p.time+(p.anomaly? " · "+p.anomaly : "")+(p.mutated? " · ⚠ TẤM ẢNH NÀY KHÔNG GIỐNG LÚC MỚI CHỤP":"");
          $("galView").classList.add("on");
        });
        grid.appendChild(b);
      });
    }

    /* ================= MỞ / ĐÓNG LỚP PHỦ ================= */
    function openOverlay(which){
      if(which==="gallery"){ G.state="gallery"; renderGallery(); $("gallery").classList.add("on"); }
      if(which==="note"){ G.state="note"; $("noteModal").classList.add("on"); }
      if(document.pointerLockElement) document.exitPointerLock();
    }
    function closeOverlays(){
      $("gallery").classList.remove("on"); $("galView").classList.remove("on"); $("noteModal").classList.remove("on");
      if(G.state==="gallery"||G.state==="note") G.state="playing";
      lockPointer();
    }
    function lockPointer(){
      if(!('ontouchstart' in window) && G.state==="playing"){
        try{ const r=renderer.domElement.requestPointerLock(); if(r && r.catch) r.catch(()=>{}); }catch(err){}
      }
    }
    /* Bỏ focus khỏi mọi nút sau khi bấm — tránh phím Space kích hoạt lại nút thay vì giơ máy */
    document.addEventListener("click",e=>{ const b=e.target.closest("button"); if(b) b.blur(); });

    /* ================= KẾT THÚC GAME ================= */
    function endStats(prefix){
      $(prefix+"Anom").textContent=G.captured+"/8";
      $(prefix+"Shots").textContent=G.shots;
      $(prefix+"Time").textContent=fmtTime(G.elapsed);
    }
    function gameOver(cause){
      if(G.dead) return; G.dead=true; G.state="over";
      if(document.pointerLockElement) document.exitPointerLock();
      const scare=$("scare"); scare.classList.add("on"); AudioSys.scare();
      setTimeout(()=>{
        scare.classList.remove("on");
        $("overText").textContent = cause==="pin"
          ? "Pin cạn. Màn hình tắt. Trong bóng tối tuyệt đối của hành lang, bạn nghe tiếng bước chân dừng lại ngay sau lưng — rồi không còn nghe gì nữa."
          : "Nó đã đứng sau lưng bạn từ lâu rồi. Cuộn băng chỉ còn ghi lại tiếng thét và một khuôn mặt trắng bệch lao thẳng vào ống kính.";
        endStats("ov"); $("overScreen").classList.add("on");
      }, 1250);
    }
    function winGame(){
      if(G.dead) return; G.dead=true; G.state="win";
      if(document.pointerLockElement) document.exitPointerLock();
      $("wnBatt").textContent=Math.round(G.battery)+"%";
      endStats("wn"); $("winScreen").classList.add("on"); AudioSys.soul();
    }

    /* ================= CHƠI LẠI TỪ ĐẦU =================
       Reset tại chỗ, KHÔNG dùng location.reload(): trang chạy trong iframe
       sandbox nên reload có thể bị chặn / không có tác dụng — nút bấm "chết".
       Hàm này đặt lại toàn bộ trạng thái rồi bắt đầu ván mới ngay lập tức,
       giữ nguyên cài đặt độ khó / chớp flash người chơi đã chọn. */
    function resetGame(){
      gameRun++; /* vô hiệu mọi setTimeout còn treo của ván cũ */
      /* Trạng thái chính */
      G.raised=false; G.ir=false;
      G.battery=CONFIG.batteryMax; G.shots=0; G.captured=0; G.curse=0;
      G.processing=false; G.photos=[]; G.mutatedDone=false;
      G.exitOpen=false; G.dead=false; G.elapsed=0;
      G.startTime=performance.now();
      /* Dị thường trở lại trạng thái chưa chụp */
      anomalies.forEach(a=>{ a.captured=false; a.obj.visible=false; });
      /* Thực thể rình rập rút lui */
      stalker.active=false; stalker.dist=999; stalker.banishCd=0; stalker.touchCd=0;
      if(stalker.obj) stalker.obj.visible=false;
      /* Pin dự phòng + ghi chú trở lại như ban đầu */
      pickups.forEach(pk=>{ pk.taken=false; pk.mesh.visible=true; if(pk.halo) pk.halo.visible=true; });
      notes.forEach(n=>{ n.read=false; });
      /* Biển EXIT về trạng thái khóa */
      if(exitLightMesh) exitLightMesh.material.color.set(0xffffff);
      /* Người chơi về điểm xuất phát, xóa phím đang giữ + cần gạt cảm ứng */
      player.x=0; player.z=26; player.yaw=0; player.pitch=0;
      player.vx=0; player.vz=0; player.bobT=0; player.stepT=0;
      for(const k in keys) keys[k]=false;
      look.dx=0; look.dy=0;
      joyVec.x=0; joyVec.y=0; joyVec.active=false;
      nearInteract=null; heartT=0; lowBattWarned=0;
      if(AudioSys.noiseGain) AudioSys.noiseGain.gain.value=0.05;
      /* Giao diện: đóng mọi màn hình kết thúc / lớp phủ, hạ máy, tắt IR */
      ["titleScreen","overScreen","winScreen","gallery","noteModal","processing","scare"].forEach(id=>$(id).classList.remove("on"));
      $("galView").classList.remove("on");
      $("lcd").classList.remove("on");
      $("stage").classList.remove("ir");
      $("objective").style.display="block";
      $("hudRight").style.display="flex";
      $("dangerVig").style.opacity=0;
      $("flashFx").style.opacity=0;
      $("interactPrompt").style.display="none";
      $("afFrame").className="af";
      $("tRaise").classList.remove("on"); $("tMode").classList.remove("on");
      clearTimeout(toastTimer); $("toast").style.opacity=0;
      /* Bắt đầu ván mới ngay */
      AudioSys.init(); AudioSys.resume();
      G.state="playing";
      updateHUD(); updateStamp();
      lockPointer();
      toast("Cuộn băng mới. Giơ máy lên bằng phím SPACE — chụp đủ 8 dị thường rồi ra cửa EXIT.","",3400);
    }

    /* ================= VÒNG LẶP CHÍNH ================= */
    let grainT=0, stampT=0, lowBattWarned=0;
    function animate(){
      requestAnimationFrame(animate);
      const dt=Math.min(clock.getDelta(),0.05);
      if(G.state==="playing"){
        G.elapsed=(performance.now()-G.startTime)/1000;
        updatePlayer(dt);
        updateStalker(dt);
        checkInteract();
        /* Pin: IR hao pin, flash đã trừ lúc chụp */
        if(G.ir && G.raised) G.battery=Math.max(0,G.battery - CONFIG.irDrainPerSec*dt);
        if(G.battery<=0 && G.ir){ G.ir=false; toast("HẾT PIN — IR TỰ TẮT.","bad",2000); }
        if(G.battery<=20 && lowBattWarned!==20 && G.battery>10){ lowBattWarned=20; AudioSys.beep(false); toast("⚠ PIN CÒN "+Math.round(G.battery)+"% — TÌM PIN DỰ PHÒNG!","bad",2600); }
        if(G.battery<=10 && lowBattWarned!==10){ lowBattWarned=10; AudioSys.beep(false); toast("⚠ PIN SẮP CẠN!","bad",2200); }
        if(G.battery>25) lowBattWarned=0;
        /* Mức nguyền tự lắng xuống rất chậm */
        G.curse=clamp(G.curse - dt*0.55, 0, 100);
        /* Dị thường: hiện/ẩn theo trạng thái máy + nhấp nháy nhẹ kiểu bóng ma */
        const now=performance.now();
        anomalies.forEach(a=>{
          if(a.captured) return;
          let vis=anomalyVisibleNow(a);
          if(vis && a.def.type==="ghost") vis = Math.sin(now*0.0016 + a.idx*2.4) > -0.85;
          a.obj.visible=vis;
          if(a.obj.visible && a.def.type==="ghost") a.obj.lookAt(player.x, a.obj.position.y, player.z);
        });
        /* Khung AF đổi màu khi có mục tiêu */
        let hot=false; const v=new THREE.Vector3();
        anomalies.forEach(a=>{ if(anomalyVisibleNow(a)){ v.set(a.def.x,(a.def.y||0)+1.1,a.def.z).project(camera);
          const d=camera.position.distanceTo(new THREE.Vector3(a.def.x,1,a.def.z));
          if(v.z<1 && Math.abs(v.x)<CONFIG.captureCone && Math.abs(v.y)<CONFIG.captureCone && d<CONFIG.captureRange) hot=true; } });
        $("afFrame").className="af"+(hot?" hot":"");
        /* Đèn hành lang chập chờn */
        flickerLights.forEach(f=>{
          const n=Math.sin(now*0.02+f.seed)*Math.sin(now*0.0037+f.seed*2);
          f.light.intensity = f.base * (n>0.86? 0.08 : rand(0.82,1.05));
          f.bulb.material.color.setScalar(f.light.intensity>0.2? 0.75:0.12);
        });
        flashLight.intensity*=Math.pow(0.0001,dt*3.2); if(flashLight.intensity<0.02) flashLight.intensity=0;
        pickups.forEach(pk=>{ if(!pk.taken){ pk.mesh.rotation.y+=dt*1.6; pk.mesh.position.y=0.65+Math.sin(now*0.003+pk.x)*0.05; } });
        /* Về đích */
        if(G.exitOpen && Math.hypot(player.x-exitZone.x, player.z-exitZone.z)<1.6) winGame();
        /* Nhiễu hạt tăng theo mức nguyền + khi nó gần */
        grainT-=dt;
        if(grainT<=0){
          grainT=0.09;
          const gc=$("grain").getContext("2d"), id=gc.createImageData(160,90), dd=id.data;
          for(let i=0;i<dd.length;i+=4){ const val=Math.random()*255; dd[i]=dd[i+1]=dd[i+2]=val; dd[i+3]=26; }
          gc.putImageData(id,0,0);
          $("grain").style.opacity = 0.05 + G.curse*0.0022 + clamp(1-stalker.dist/14,0,1)*0.16;
        }
        stampT-=dt; if(stampT<=0){ stampT=0.25; updateStamp(); updateHUD(); }
      }
      renderer.render(scene,camera);
    }

    /* ================= ĐIỀU KHIỂN ================= */
    function setRaised(on){
      if(G.state!=="playing") return;
      if(on && G.battery<=0){ AudioSys.beep(false); toast("HẾT PIN — MÁY KHÔNG LÊN NGUỒN.","bad",2000); return; }
      G.raised=on;
      $("lcd").classList.toggle("on",on);
      $("objective").style.display = on? "none":"block";
      $("hudRight").style.display = on? "none":"flex";
      $("stage").classList.toggle("ir", on&&G.ir);
      if(!on){ G.ir=false; $("stage").classList.remove("ir"); }
      updateHUD();
    }
    function toggleMode(){
      if(!G.raised || G.state!=="playing") return;
      if(!G.ir && G.battery<=2){ AudioSys.beep(false); toast("PIN QUÁ YẾU CHO CHẾ ĐỘ IR.","bad",1800); return; }
      G.ir=!G.ir; AudioSys.blip(G.ir?980:620,0.08,"square",0.06);
      $("stage").classList.toggle("ir",G.ir);
      toast(G.ir? "CHẾ ĐỘ IR — NHÌN ĐÊM (hao pin)":"CHẾ ĐỘ FLASH AUTO","",1300);
      updateHUD();
    }
    addEventListener("keydown",e=>{
      if(e.code==="Tab"){ e.preventDefault(); if(G.state==="playing") openOverlay("gallery"); else if(G.state==="gallery") closeOverlays(); return; }
      keys[e.code]=true;
      if(G.state!=="playing"){
        if(e.code==="KeyE" && G.state==="note") closeOverlays();
        return;
      }
      if(e.code==="Space"){ e.preventDefault(); setRaised(!G.raised); }
      if(e.code==="KeyF") takePhoto();
      if(e.code==="KeyR") toggleMode();
      if(e.code==="KeyE") doInteract();
      if(e.code==="KeyM") toggleMute();
    });
    addEventListener("keyup",e=>{ keys[e.code]=false; });
    document.addEventListener("pointerlockchange",()=>{ pointerLocked = document.pointerLockElement===renderer.domElement; });
    document.addEventListener("mousemove",e=>{
      if(G.state!=="playing") return;
      if(pointerLocked){ look.dx+=e.movementX; look.dy+=e.movementY; }
      else if(dragging){ look.dx+=e.clientX-lastMX; look.dy+=e.clientY-lastMY; lastMX=e.clientX; lastMY=e.clientY; }
    });
    document.addEventListener("mousedown",e=>{
      if(G.state!=="playing") return;
      if(e.target.closest("button")||e.target.closest(".screen")) return;
      if(!pointerLocked && !('ontouchstart' in window)){ lockPointer(); dragging=true; lastMX=e.clientX; lastMY=e.clientY; return; }
      if(e.button===0 && G.raised) takePhoto();
      if(e.button===2) setRaised(!G.raised);
    });
    document.addEventListener("mouseup",()=>{ dragging=false; });
    document.addEventListener("contextmenu",e=>{ if(G.state==="playing") e.preventDefault(); });
    addEventListener("resize",()=>{
      if(!camera || !renderer) return;
      camera.aspect=innerWidth/innerHeight; camera.updateProjectionMatrix();
      renderer.setSize(innerWidth,innerHeight);
    });
    function toggleMute(){
      settings.muted=!settings.muted; AudioSys.setMuted(settings.muted);
      $("btnMute").textContent = settings.muted? "✕":"♪";
    }
    /* --- Cảm ứng --- */
    if('ontouchstart' in window) document.body.classList.add("touch");
    const joyEl=$("joy"), knob=$("joyKnob"); let joyId=null;
    joyEl.addEventListener("touchstart",e=>{ joyId=e.changedTouches[0].identifier; joyVec.active=true; },{passive:true});
    addEventListener("touchmove",e=>{
      for(const t of e.changedTouches){
        if(t.identifier===joyId){
          const r=joyEl.getBoundingClientRect(), cx=r.left+r.width/2, cy=r.top+r.height/2;
          let dx=(t.clientX-cx)/(r.width/2), dy=(t.clientY-cy)/(r.height/2);
          const l=Math.hypot(dx,dy); if(l>1){ dx/=l; dy/=l; }
          joyVec.x=dx; joyVec.y=dy;
          knob.style.transform=`translate(${dx*34}px,${dy*34}px)`;
        } else if(G.state==="playing" && t.clientX>innerWidth*0.4 && t.clientY<innerHeight*0.62){
          if(lastMX!==0){ look.dx+=(t.clientX-lastMX)*2.4; look.dy+=(t.clientY-lastMY)*2.4; }
          lastMX=t.clientX; lastMY=t.clientY;
        }
      }
    },{passive:true});
    addEventListener("touchend",e=>{
      for(const t of e.changedTouches){ if(t.identifier===joyId){ joyId=null; joyVec.active=false; joyVec.x=joyVec.y=0; knob.style.transform=""; } }
      lastMX=0;
    });
    const bindTap=(id,fn)=>{ const el=$(id); el.addEventListener("click",e=>{ e.preventDefault(); fn(el); }); };
    bindTap("tRaise",el=>{ setRaised(!G.raised); el.classList.toggle("on",G.raised); });
    bindTap("tShoot",()=>takePhoto());
    bindTap("tMode",el=>{ toggleMode(); el.classList.toggle("on",G.ir); });
    bindTap("tAct",()=>{ if(G.state==="note") closeOverlays(); else doInteract(); });

    /* ================= NÚT GIAO DIỆN + CÀI ĐẶT ================= */
    document.querySelectorAll(".chip").forEach(ch=>{
      ch.addEventListener("click",()=>{
        document.querySelectorAll(`.chip[data-set="${ch.dataset.set}"]`).forEach(c=>c.setAttribute("aria-pressed","false"));
        ch.setAttribute("aria-pressed","true");
        settings[ch.dataset.set]=ch.dataset.val;
      });
    });
    $("btnGallery").addEventListener("click",()=>{ if(G.state==="playing") openOverlay("gallery"); });
    $("btnGalClose").addEventListener("click",closeOverlays);
    $("btnGalBack").addEventListener("click",()=>$("galView").classList.remove("on"));
    $("btnMute").addEventListener("click",toggleMute);
    $("btnNoteClose").addEventListener("click",closeOverlays);
    $("btnRetry").addEventListener("click",resetGame);
    $("btnAgain").addEventListener("click",resetGame);
    $("btnStart").addEventListener("click",()=>{
      if(typeof THREE==="undefined" || !renderer){ toast("Chưa tải được thư viện 3D — kiểm tra mạng rồi tải lại trang.","bad",3000); return; }
      AudioSys.init(); AudioSys.resume();
      $("titleScreen").classList.remove("on");
      G.state="playing"; G.startTime=performance.now();
      updateHUD(); updateStamp();
      lockPointer();
      toast("Giơ máy lên bằng phím SPACE — mắt thường không thấy chúng đâu.","",3400);
      setTimeout(()=>{ if(G.state==="playing" && !stalker.active && G.captured<2) AudioSys.whisper(); }, 45000);
    });

    /* ================= KHỞI TẠO ================= */
    if(typeof THREE==="undefined"){
      document.querySelector("#titleScreen .story").innerHTML="Không tải được thư viện 3D (Three.js) — kiểm tra kết nối mạng rồi tải lại trang.";
    } else {
      buildWorld(); buildAnomalies(); buildStalker(); buildInteractables();
      animate();
    }
