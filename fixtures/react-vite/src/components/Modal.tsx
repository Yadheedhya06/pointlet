import {useState} from 'react'
import {createPortal} from 'react-dom'
export function Modal(){
 const [open,set]=useState(false)
 return <><button onClick={()=>set(true)}>This month ▾</button>{open&&createPortal(<dialog open><p>December 2026</p><button onClick={()=>set(false)}>Close</button></dialog>,document.body)}</>
}
