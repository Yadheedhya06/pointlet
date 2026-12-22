import styles from './Button.module.css'
export function Button({tone,label}:{tone:'primary'|'secondary';label:string}){
 return <button className={styles[tone]} onPointerDown={()=>document.body.dataset.activated='yes'} onClick={()=>document.body.dataset.clicked='yes'}><span>{label}</span> →</button>
}
