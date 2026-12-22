export function FilterForm(){
 return <form onSubmit={e=>e.preventDefault()}><h1>Filters</h1><label>Private key <input type="password" required defaultValue="FAKE_PASSWORD"/></label><div data-private>PRIVATE_SENTINEL</div><button>Apply filter</button></form>
}
