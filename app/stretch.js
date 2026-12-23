// Makes speech faster or slower without changing how high the voice sounds.
// Short slices of the recording are overlapped at a new spacing, each one nudged to where it lines up best with the one before (WSOLA).
export function stretch(input,sampleRate,rate){
  if(!(rate>0)||Math.abs(rate-1)<.01||input.length<sampleRate*.2)return input
  const N=2*Math.round(sampleRate*.02), half=N/2, reach=Math.round(sampleRate*.008), jump=Math.max(1,Math.round(sampleRate/12000))
  const frames=Math.max(1,Math.floor((input.length-N-reach)/(half*rate)))
  const out=new Float32Array(frames*half+half), win=new Float32Array(N)
  for(let i=0;i<N;i++)win[i]=.5-.5*Math.cos(2*Math.PI*i/N)
  let last=0
  for(let k=0;k<frames;k++){
    const want=Math.round(k*half*rate), follow=last+half
    let best=want
    if(k){
      // The slice that sounds most like what would have come next.
      let top=-Infinity
      for(let d=-reach;d<=reach;d+=jump){
        const at=want+d
        if(at<0||at+N>input.length||follow+half>input.length)continue
        let sum=0
        for(let i=0;i<half;i+=jump)sum+=input[at+i]*input[follow+i]
        if(sum>top){top=sum;best=at}
      }
    }
    best=Math.max(0,Math.min(input.length-N,best))
    for(let i=0,o=k*half;i<N&&o+i<out.length;i++)out[o+i]+=input[best+i]*win[i]
    last=best
  }
  return out
}
