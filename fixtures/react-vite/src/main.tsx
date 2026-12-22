import {createRoot} from 'react-dom/client'
import {Dashboard} from './pages/Dashboard'
import {FilterForm} from './components/FilterForm'
import './styles/tokens.css'
import './styles/app.css'
function Edge(){
 return <><h1>Rendering boundaries</h1><canvas width="160" height="80"/><iframe title="Embedded" sandbox="" srcDoc="<p>Other origin</p>"/><div id="closed" ref={el=>{if(el&&!el.childNodes.length){el.attachShadow({mode:'closed'}).innerHTML='<p>Private shadow tree</p>';el.append(' ')}}}/><div style={{height:'130vh'}}/><div className="marker">Scroll marker</div></>
}
function App(){
 return <><header><nav><b>◉ &nbsp; Orbit</b><a href="/dashboard">Overview</a><a href="/forms">Filters</a><a href="/edge-cases">Lab</a><small>Sample workspace</small></nav></header>
 <main>{location.pathname==='/forms'?<FilterForm/>:location.pathname==='/edge-cases'?<Edge/>:<Dashboard/>}</main></>
}
createRoot(document.getElementById('root')!).render(<App/>)
