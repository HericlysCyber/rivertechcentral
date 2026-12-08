/* River Tech Central V26 — leitor de código de barras pela câmera.
   Usa o leitor nativo do navegador (Chrome/Android) e, se não existir, a biblioteca
   html5-qrcode (iPhone/Safari). A câmera só funciona em HTTPS (ou localhost).

   Uso:
     const leitor = RiverLeitor.criar({
       video: elementoVideo,            // <video playsinline muted>
       fallback: elementoDiv,           // <div> usado pela biblioteca alternativa
       onCodigo: codigo => {...},       // chamado a cada leitura válida
       onErro: mensagem => {...}        // opcional
     });
     await leitor.iniciar();  leitor.parar();
*/
(function () {
  const FORMATOS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf"];
  const INTERVALO_MS = 300;       // frequência de leitura do detector nativo
  const REPETICAO_MS = 2500;      // ignora o mesmo código lido de novo dentro deste tempo

  function criar(opcoes) {
    const o = opcoes || {};
    let stream = null, timer = null, fallback = null, ativo = false, lendo = false;
    let ultimo = "", ultimoEm = 0;

    const erro = (m) => { if (typeof o.onErro === "function") o.onErro(m); };

    function lerCodigo(texto) {
      const codigo = String(texto || "").trim();
      if (!codigo) return;
      const agora = Date.now();
      if (codigo === ultimo && agora - ultimoEm < REPETICAO_MS) return;
      ultimo = codigo; ultimoEm = agora;
      try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) { /* sem vibração */ }
      if (typeof o.onCodigo === "function") o.onCodigo(codigo);
    }

    function carregarBiblioteca() {
      if (window.Html5Qrcode) return Promise.resolve();
      return new Promise((ok, falha) => {
        const s = document.createElement("script");
        s.src = "https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js";
        s.onload = ok; s.onerror = () => falha(new Error("biblioteca não carregou"));
        document.head.appendChild(s);
      });
    }

    async function iniciar() {
      if (ativo) return true;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        erro("Este navegador não liberou a câmera. No celular, a página precisa abrir por HTTPS.");
        return false;
      }

      // 1) leitor nativo
      if ("BarcodeDetector" in window && o.video) {
        try {
          const suportados = await window.BarcodeDetector.getSupportedFormats();
          const formatos = FORMATOS.filter((f) => suportados.includes(f));
          const detector = new window.BarcodeDetector(formatos.length ? { formats: formatos } : undefined);
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
          o.video.srcObject = stream;
          await o.video.play();
          o.video.style.display = "block";
          ativo = true;
          timer = setInterval(async () => {
            if (lendo || o.video.readyState < 2) return;
            lendo = true;
            try {
              const achados = await detector.detect(o.video);
              if (achados.length) lerCodigo(achados[0].rawValue);
            } catch (e) { /* quadro sem código */ }
            lendo = false;
          }, INTERVALO_MS);
          return true;
        } catch (e) {
          parar(true);
          if (e && e.name === "NotAllowedError") {
            erro("Permita o acesso à câmera no navegador e tente de novo.");
            return false;
          }
          // qualquer outro erro: tenta a biblioteca alternativa
        }
      }

      // 2) biblioteca alternativa
      try {
        await carregarBiblioteca();
        if (!o.fallback) throw new Error("sem área para o leitor");
        if (!o.fallback.id) o.fallback.id = "leitorFallback" + Math.random().toString(16).slice(2, 7);
        fallback = new window.Html5Qrcode(o.fallback.id);
        await fallback.start({ facingMode: "environment" }, { fps: 10, qrbox: { width: 280, height: 140 } },
          (texto) => lerCodigo(texto), () => {});
        ativo = true;
        return true;
      } catch (e) {
        parar(true);
        erro("Não foi possível abrir a câmera. Verifique a permissão e se a página está em HTTPS. Você pode digitar o código.");
        return false;
      }
    }

    function parar() {
      clearInterval(timer); timer = null;
      if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
      if (o.video) { try { o.video.pause(); } catch (e) {} o.video.srcObject = null; o.video.style.display = "none"; }
      if (fallback) { const f = fallback; fallback = null; f.stop().then(() => f.clear()).catch(() => {}); }
      ativo = false; lendo = false;
    }

    return { iniciar, parar, get ativo() { return ativo; }, simular: lerCodigo };
  }

  window.RiverLeitor = { criar };
})();
