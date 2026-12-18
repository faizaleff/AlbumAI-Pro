import React,{useEffect,useRef} from 'react';
import SidebarButton from './SidebarButton';

export function RulerToggle({disabled,visible,onToggle,onHold,children}){
    const timer=useRef(null),held=useRef(false);
    const cancel=()=>{clearTimeout(timer.current);timer.current=null;};
    useEffect(()=>{document.addEventListener('mouseup',cancel);window.addEventListener('blur',cancel);return()=>{cancel();document.removeEventListener('mouseup',cancel);window.removeEventListener('blur',cancel);};},[]);
    useEffect(()=>{if(disabled)cancel();},[disabled]);
    return <SidebarButton className="design-icon-tool" disabled={disabled}
        aria-label="Rulers and snapping (Cmd/Ctrl+R)" aria-pressed={visible} aria-haspopup="menu"
        title="Show / hide rulers · Hold for ruler and snap options"
        onMouseDown={e=>{if(disabled||e.button>0)return;cancel();held.current=false;timer.current=setTimeout(()=>{held.current=true;onHold();},500);}}
        onMouseLeave={cancel} onClick={()=>{cancel();if(held.current){held.current=false;return;}onToggle();}}>{children}</SidebarButton>;
}
