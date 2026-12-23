// Deliver 32 ms blocks of 16 kHz mono PCM. Never route the microphone to the speakers.
class Capture extends AudioWorkletProcessor {
  constructor(){
    super()
    this.open=false
    this.port.onmessage=({data})=>{
      this.open=data
      this.size=this.phase=this.sum=this.count=0
      this.block=new Int16Array(512)
    }
  }
  process(inputs){
    const channel=inputs[0]?.[0]
    if(!this.open||!channel)return true
    for(const sample of channel){
      this.sum+=sample;this.count++;this.phase+=16000
      if(this.phase<sampleRate)continue
      this.phase-=sampleRate
      this.block[this.size++]=Math.max(-32768,Math.min(32767,Math.round(32768*this.sum/this.count)))
      this.sum=this.count=0
      if(this.size===512){
        this.port.postMessage(this.block,[this.block.buffer])
        this.block=new Int16Array(512);this.size=0
      }
    }
    return true
  }
}
registerProcessor('eli5-mic',Capture)
