window.__ModuleLoader__.load({
  id: 'cnote-pdf',
  factory(require) {
    const module = { exports: {} }
    ;(function (module, exports, require) {
"use strict";var d=Object.create;var o=Object.defineProperty;var l=Object.getOwnPropertyDescriptor;var c=Object.getOwnPropertyNames;var f=Object.getPrototypeOf,u=Object.prototype.hasOwnProperty;var m=(e,t)=>{for(var a in t)o(e,a,{get:t[a],enumerable:!0})},s=(e,t,a,r)=>{if(t&&typeof t=="object"||typeof t=="function")for(let i of c(t))!u.call(e,i)&&i!==a&&o(e,i,{get:()=>t[i],enumerable:!(r=l(t,i))||r.enumerable});return e};var h=(e,t,a)=>(a=e!=null?d(f(e)):{},s(t||!e||!e.__esModule?o(a,"default",{value:e,enumerable:!0}):a,e)),g=e=>s(o({},"__esModule",{value:!0}),e);var v={};m(v,{default:()=>b});module.exports=g(v);var p=h(require("react"),1),n=p.createElement;function w(e){return`/api/vault-index/asset?path=${encodeURIComponent(e)}`}function y({file:e}){if(!e)return n("div",{style:{padding:24,opacity:.6}},"No PDF");let t=w(e.path);return n("div",{style:{display:"flex",flexDirection:"column",height:"100%",minHeight:0}},n("div",{style:{flex:"0 0 auto",display:"flex",gap:8,alignItems:"center",padding:"6px 10px",borderBottom:"1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.2))",color:"var(--dsw-alias-label-secondary, inherit)",fontSize:11}},n("span",{style:{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}},e.path),n("a",{href:t,target:"_blank",rel:"noopener noreferrer",style:{marginLeft:"auto",color:"var(--dsw-alias-brand-primary, #4ea1ff)"}},"Open in tab")),n("iframe",{src:t,title:e.path,style:{flex:"1 1 auto",width:"100%",minHeight:0,border:0,background:"var(--dsw-alias-bg-base, transparent)"}}))}var b={apply(e){let t=e.get?e.get("cnoteWorkspace"):void 0;if(!t||typeof t.registerView!="function"){console.warn("[cnote-pdf] cnote-workspace is unavailable");return}let a=t.registerView({id:"cnote.pdf",title:"PDF",match:r=>r&&(/\.pdf$/i.test(r.path)||r.metadata?.attachment?.mime==="application/pdf")?200:0,component:y});e.effect(()=>a,"cnote-pdf: view")}};

    })(module, module.exports, require)
    return module.exports.default ?? module.exports
  },
})
