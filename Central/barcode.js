/* River Tech — gerador de código de barras Code 128 (subconjunto B) em SVG.
   Funciona offline, sem bibliotecas externas. Lido por qualquer leitor comum de código de barras. */
(function(){
  const P=["212222","222122","222221","121223","121322","131222","122213","122312","132212","221213","221312","231212","112232","122132","122231","113222","123122","123221","223211","221132","221231","213212","223112","312131","311222","321122","321221","312212","322112","322211","212123","212321","232121","111323","131123","131321","112313","132113","132311","211313","231113","231311","112133","112331","132131","113123","113321","133121","313121","211331","231131","213113","213311","213131","311123","311321","331121","312113","312311","332111","314111","221411","431111","111224","111422","121124","121421","141122","141221","112214","112412","122114","122411","142112","142211","241211","221114","413111","241112","134111","111242","121142","121241","114212","124112","124211","411212","421112","421211","212141","214121","412121","111143","111341","131141","114113","114311","411113","411311","113141","114131","311141","411131","211412","211214","211232","2331112"];

  // devolve a sequência de larguras (barra, espaço, barra, ...) em módulos
  function larguras(texto){
    const t=String(texto);
    if(!t.length)throw new Error("Código vazio.");
    const cod=[104]; // START B
    for(const ch of t){
      const c=ch.charCodeAt(0);
      if(c<32||c>126)throw new Error("Use apenas letras sem acento, números e símbolos comuns no código do cartão.");
      cod.push(c-32);
    }
    let soma=104;
    for(let i=1;i<cod.length;i++)soma+=cod[i]*i;
    cod.push(soma%103);
    cod.push(106); // STOP
    return cod.map(c=>P[c]).join("");
  }

  function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}

  // SVG do código de barras. opções: modulo (px por módulo), altura, margem (zona de silêncio, em módulos), legenda (true/false)
  function code128Svg(texto,{modulo=2,altura=64,margem=10,legenda=true}={}){
    const w=larguras(texto);
    let x=margem*modulo, barras="", bar=true;
    for(const d of w){
      const lar=Number(d)*modulo;
      if(bar)barras+=`<rect x="${x}" y="0" width="${lar}" height="${altura}"/>`;
      x+=lar; bar=!bar;
    }
    const largura=x+margem*modulo;
    const extra=legenda?16:0;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${largura} ${altura+extra}" width="${largura}" height="${altura+extra}" role="img" aria-label="Código de barras ${esc(texto)}"><rect width="${largura}" height="${altura+extra}" fill="#fff"/><g fill="#000">${barras}</g>${legenda?`<text x="${largura/2}" y="${altura+13}" font-family="Arial,Helvetica,sans-serif" font-size="12" text-anchor="middle" fill="#000">${esc(texto)}</text>`:""}</svg>`;
  }

  window.RiverBarcode={larguras,code128Svg};
})();
