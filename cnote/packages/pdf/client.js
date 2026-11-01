window.__ModuleLoader__.load({
  id: 'cnote-pdf',
  factory(require) {
    const module = { exports: {} }
    ;(function (module, exports, require) {
"use strict";var d=Object.create;var o=Object.defineProperty;var l=Object.getOwnPropertyDescriptor;var f=Object.getOwnPropertyNames;var c=Object.getPrototypeOf,u=Object.prototype.hasOwnProperty;var g=(e,t)=>{for(var a in t)o(e,a,{get:t[a],enumerable:!0})},s=(e,t,a,i)=>{if(t&&typeof t=="object"||typeof t=="function")for(let n of f(t))!u.call(e,n)&&n!==a&&o(e,n,{get:()=>t[n],enumerable:!(i=l(t,n))||i.enumerable});return e};var m=(e,t,a)=>(a=e!=null?d(c(e)):{},s(t||!e||!e.__esModule?o(a,"default",{value:e,enumerable:!0}):a,e)),h=e=>s(o({},"__esModule",{value:!0}),e);var v={};g(v,{default:()=>w});module.exports=h(v);var p=m(require("react"),1),r=p.createElement;function y(e){return`/api/vault-index/asset?path=${encodeURIComponent(e)}`}function b({file:e}){if(!e)return r("div",{style:{padding:24,opacity:.6}},"No PDF");let t=y(e.path);return r("div",{style:{display:"flex",flexDirection:"column",height:"100%",minHeight:0}},r("div",{style:{flex:"0 0 auto",display:"flex",gap:8,alignItems:"center",padding:"6px 10px",borderBottom:"1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.2))",color:"var(--dsw-alias-label-secondary, inherit)",fontSize:11}},r("span",{style:{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}},e.path),r("a",{href:t,target:"_blank",rel:"noopener noreferrer",style:{marginLeft:"auto",color:"var(--dsw-alias-brand-primary, #4ea1ff)"}},"Open in tab")),r("iframe",{src:t,title:e.path,style:{flex:"1 1 auto",width:"100%",minHeight:0,border:0,background:"var(--dsw-alias-bg-base, transparent)"}}))}var w={apply(e){let t=a=>{if(!a||typeof a.registerView!="function")return;let i=a.registerView({id:"cnote.pdf",title:"PDF",match:n=>n&&(/\.pdf$/i.test(n.path)||n.metadata?.attachment?.mime==="application/pdf")?200:0,component:b});e.effect(()=>i,"cnote-pdf: view")};typeof e.inject=="function"?e.inject(["cnoteWorkspace"],a=>{t(a.get?a.get("cnoteWorkspace"):void 0)}):t(e.get?e.get("cnoteWorkspace"):void 0)}};

    })(module, module.exports, require)
    return module.exports.default ?? module.exports
  },
})
