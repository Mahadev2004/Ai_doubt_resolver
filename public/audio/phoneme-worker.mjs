// Experimental opt-in. Audio stays in this browser; only model assets are fetched.
const MODEL='qnighy/wav2vec2-xlsr-53-espeak-cv-ft-ONNX';
let recognizer,extractor,vocab=[];
try{
 const lib=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2');
 lib.env.allowLocalModels=false;
 lib.env.backends.onnx.wasm.numThreads=1;
 recognizer=await lib.AutoModelForCTC.from_pretrained(MODEL,{dtype:'q4',device:'wasm'});
 extractor=await lib.Wav2Vec2FeatureExtractor.from_pretrained(MODEL);
 const response=await fetch('https://huggingface.co/'+MODEL+'/resolve/main/vocab.json');
 if(!response.ok)throw Error('vocabulary unavailable');
 for(const [token,id] of Object.entries(await response.json()))vocab[id]=token;
 postMessage({type:'ready'});
}catch{postMessage({type:'error'});}
function resample(pcm,rate){
 if(rate===16000)return pcm;
 const n=Math.floor(pcm.length*16000/rate),out=new Float32Array(n);
 // Average input intervals to reduce aliasing for the native 24 kHz stream.
 for(let i=0;i<n;i++){const a=i*rate/16000,b=(i+1)*rate/16000;let sum=0;for(let j=Math.floor(a);j<Math.ceil(b);j++)sum+=(pcm[j]||0)*Math.max(0,Math.min(b,j+1)-Math.max(a,j));out[i]=sum/(b-a);}
 return out;
}
self.onmessage=async({data})=>{
 if(!recognizer||!extractor)return;
 const {pcm,rate,start,epoch}=data;
 try{
  const {logits}=await recognizer(await extractor(resample(pcm,rate)));
  const [,frames,size]=logits.dims,values=logits.data,out=[];
  // Wav2Vec2 convolutional stride is 320 samples at 16 kHz (20 ms), receptive field 400.
  for(let t=0;t<frames;t++){
   let best=0;for(let k=1;k<size;k++)if(values[t*size+k]>values[t*size+best])best=k;
   const phone=vocab[best];if(phone&&!phone.startsWith('<')&&phone!=='|')out.push({time:start+.0125+t*.02,phone});
  }
  postMessage({type:'result',epoch,frames:out});
 }catch{postMessage({type:'error'});}
};
