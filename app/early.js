// The page starts as the lesson with its loading screen. The other views drop both before anything is drawn.
{
  const q=new URLSearchParams(location.search)
  if(q.get('full')==='1'||q.get('webcam')==='1')document.body.classList.remove('learn','booting')
}
