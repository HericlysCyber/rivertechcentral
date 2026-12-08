"""
central_auth.py — ligação do Cartazeamento com a CENTRAL (mesma integração do Dashboard).

COMO FUNCIONA
-------------
A Central abre o Cartazeamento dentro de um iframe e envia o login do cliente (token do
Supabase da Central) por postMessage. O navegador repassa esse token ao Flask no cabeçalho
"Authorization: Bearer ...". Este módulo NÃO decide nada sozinho: ele repassa o token à Edge
Function "produto-lookup" da Central, que:

  1. confere o login e o acesso do cliente;
  2. descobre se o cliente usa o River Tech ERP (integração nativa) ou o catálogo da Central
     (cliente com sistema próprio);
  3. devolve nome, unidade, preço e preço promocional.

Assim o servidor do Cartazeamento não precisa de chave de ERP nenhuma e um cliente nunca
enxerga os produtos de outro.

VARIÁVEIS DE AMBIENTE (.env do Cartazeamento)
  CENTRAL_SUPABASE_URL       https://SEU-PROJETO-DA-CENTRAL.supabase.co
  CENTRAL_SUPABASE_ANON_KEY  chave PÚBLICA (publishable/anon) do projeto da Central — a mesma do config.js
  PERMITIR_ERP_LEGADO        1 (padrão) mantém a tela antiga "Conexões de ERP"; 0 exige o login da Central
"""

import json
import os
import urllib.error
import urllib.request

import erp

TEMPO_LIMITE = 10  # segundos esperando a Central responder

# Unidades que o formulário da placa aceita (mesma lista do modulo_codigo.js)
UNIDADES_PLACA = ["UN", "KG", "500G", "1KG", "L", "1L", "ML", "PCT", "CX", "FD", "PAR", "DZ"]

ROTULO_ORIGEM = {"ERP": "River Tech ERP", "CENTRAL": "Catálogo da Central"}


class CentralNaoConfigurada(Exception):
    """Faltam CENTRAL_SUPABASE_URL / CENTRAL_SUPABASE_ANON_KEY no servidor."""


class CentralAcessoNegado(Exception):
    """A Central recusou o login ou o acesso do cliente (401/403)."""

    def __init__(self, mensagem, status=403):
        super().__init__(mensagem)
        self.status = status


class CentralErro(Exception):
    """A Central ficou indisponível ou respondeu algo inesperado."""


def _config():
    url = os.environ.get("CENTRAL_SUPABASE_URL", "").strip().rstrip("/")
    chave = os.environ.get("CENTRAL_SUPABASE_ANON_KEY", "").strip()
    return url, chave


def configurada():
    url, chave = _config()
    return bool(url and chave)


def permitir_legado():
    return os.environ.get("PERMITIR_ERP_LEGADO", "1").strip() != "0"


def token_do_pedido(requisicao):
    """Extrai o token 'Bearer xxx' do pedido, ou None."""
    cabecalho = requisicao.headers.get("Authorization", "")
    partes = cabecalho.split(" ", 1)
    if len(partes) == 2 and partes[0].lower() == "bearer":
        token = partes[1].strip()
        if 20 <= len(token) <= 4096:
            return token
    return None


def _chamar_funcao(corpo, token):
    """POST na Edge Function produto-lookup. Devolve o JSON de resposta."""
    url, chave = _config()
    if not url or not chave:
        raise CentralNaoConfigurada("CENTRAL_SUPABASE_URL / CENTRAL_SUPABASE_ANON_KEY não configurados.")

    requisicao = urllib.request.Request(
        f"{url}/functions/v1/produto-lookup",
        data=json.dumps(corpo).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
            "apikey": chave,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(requisicao, timeout=TEMPO_LIMITE) as resposta:
            return json.loads(resposta.read().decode("utf-8"))
    except urllib.error.HTTPError as erro:
        mensagem = ""
        try:
            mensagem = json.loads(erro.read().decode("utf-8")).get("message", "")
        except Exception:
            pass
        if erro.code in (401, 403):
            raise CentralAcessoNegado(mensagem or "Acesso não liberado pela Central.", erro.code)
        if erro.code == 400:
            raise ValueError(mensagem or "Código inválido.")
        if erro.code == 404:
            raise CentralErro("A função produto-lookup não está publicada na Central.")
        raise CentralErro(mensagem or f"A Central respondeu com erro {erro.code}.")
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as erro:
        raise CentralErro(f"Não foi possível falar com a Central: {erro}")


def formatar_para_placa(codigo, resposta):
    """Converte a resposta da Central para o formato do formulário da placa.

    - Com promoção: 'de' = preço normal, 'por' = preço promocional.
    - Sem promoção: 'por' = preço normal (o formulário exige um preço) e 'de' fica vazio.
    """
    produto = resposta["produto"]
    unidade = str(produto.get("unidade") or "UN").upper()
    if unidade not in UNIDADES_PLACA:
        unidade = "UN"

    preco = erp.formatar_preco_br(produto.get("preco"))
    promo = erp.formatar_preco_br(produto.get("preco_promocional"))
    em_oferta = bool(produto.get("em_oferta")) and bool(promo)

    return {
        "codigo": str(codigo),
        "nome": str(produto.get("nome") or "").strip(),
        "unidade": unidade,
        "de": preco if em_oferta else "",
        "por": promo if em_oferta else preco,
        "em_oferta": em_oferta,
        "origem": resposta.get("origem", ""),
        "origem_rotulo": ROTULO_ORIGEM.get(resposta.get("origem", ""), ""),
    }


def buscar_produto(codigo, token):
    """Levanta erp.ProdutoNaoEncontrado quando a Central não conhece o código."""
    codigo = erp.normalizar_codigo(codigo)  # ValueError se for inválido
    resposta = _chamar_funcao({"action": "lookup", "codigo": codigo, "modulo": "cartazeamento"}, token)
    if not resposta.get("ok"):
        raise CentralErro(resposta.get("message") or "A Central não conseguiu consultar o produto.")
    if not resposta.get("encontrado"):
        origem = ROTULO_ORIGEM.get(resposta.get("origem", ""), "cadastro")
        raise erp.ProdutoNaoEncontrado(f"Código {codigo} não encontrado em {origem}.")
    return formatar_para_placa(codigo, resposta)
