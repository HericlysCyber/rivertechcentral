"""
erp.py — ligação do Cartazeamento com o cadastro de produtos de um ERP.

IDEIA GERAL
-----------
Cada EMPRESA tem a sua "conexão de ERP" (cadastrada na tela "Conexões de ERP").
O app chama sempre a mesma função:

    buscar_produto(codigo, conexao)

e recebe o produto num formato único, não importa de qual ERP veio:

    {
        "codigo":  "7891000100103",
        "nome":    "LEITE INTEGRAL 1L",
        "unidade": "UN",
        "por":     "4,99",     # preço atual já no formato brasileiro
        "de":      ""          # preço anterior (opcional)
    }

UMA CONEXÃO é um dicionário assim:

    {
        "tipo": "supabase" ou "api",
        "config":   {...},   # dados que podem ser exibidos (tabela, colunas, URL)
        "segredos": {...},   # chave/token: ficam só no servidor
    }

TIPO "supabase" — o cadastro de produtos está numa tabela do Supabase
    config:   url (vazio = o mesmo Supabase deste sistema), tabela,
              col_codigo, col_codigo_barras, col_nome, col_preco,
              col_unidade, col_preco_de
    segredos: chave (vazio = a SUPABASE_KEY deste sistema)

TIPO "api" — o ERP responde JSON numa URL que contém {codigo}
    config:   url, campo_nome, campo_unidade, campo_preco, campo_preco_de,
              cabecalho, prefixo
    segredos: token

MODO PADRÃO PELO .env (opcional, por compatibilidade): se ERP_MODO estiver
preenchido no .env, ele aparece como a empresa "padrão". Veja o .env.example.

IMPORTANTE: este módulo foi escrito sem acesso ao ERP real de ninguém. Os
testes usaram um servidor simulado que imita o formato do Supabase.
"""

import ipaddress
import json
import os
import re
import socket
import urllib.error
import urllib.parse
import urllib.request


class ERPNaoConfigurado(Exception):
    """Falta configurar a conexão com o ERP."""


class ProdutoNaoEncontrado(Exception):
    """O código foi consultado, mas não existe no cadastro."""


class ERPErro(Exception):
    """O ERP respondeu com erro ou ficou indisponível."""


# Códigos aceitos: letras, números, ponto, traço e underline (até 30 caracteres).
_CODIGO_VALIDO = re.compile(r"^[A-Za-z0-9._-]{1,30}$")

# Nomes de tabela/coluna do banco: letras, números e underline.
_IDENTIFICADOR = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")

# Caminho dentro de um JSON, ex.: preco.atual
_CAMINHO_JSON = re.compile(r"^[A-Za-z0-9_.]{1,60}$")

TEMPO_LIMITE = 8  # segundos esperando o ERP responder


# ------------------------------------------------------------
# Utilidades
# ------------------------------------------------------------

def normalizar_codigo(codigo):
    codigo = str(codigo or "").strip()
    if not _CODIGO_VALIDO.match(codigo):
        raise ValueError("Código inválido. Use apenas letras, números, ponto ou traço.")
    return codigo


def formatar_preco_br(valor):
    """4.99 -> '4,99'. Aceita número ou texto. Vazio se não houver preço."""
    if valor is None or valor == "":
        return ""
    try:
        if isinstance(valor, str):
            texto = valor.replace("R$", "").strip()
            if "," in texto:
                texto = texto.replace(".", "").replace(",", ".")
            numero = float(texto)
        else:
            numero = float(valor)
    except (ValueError, TypeError):
        return ""
    if numero <= 0:
        return ""
    return f"{numero:.2f}".replace(".", ",")


def _valor_por_caminho(dado, caminho):
    """Lê 'preco.atual' dentro de um JSON aninhado."""
    if not caminho:
        return None
    atual = dado
    for parte in str(caminho).split("."):
        if isinstance(atual, dict) and parte in atual:
            atual = atual[parte]
        else:
            return None
    return atual


def _montar_produto(codigo, nome, unidade, por, de):
    return {
        "codigo": str(codigo or ""),
        "nome": str(nome or "").strip(),
        "unidade": str(unidade or "UN").strip().upper() or "UN",
        "por": formatar_preco_br(por),
        "de": formatar_preco_br(de),
    }


def validar_url_externa(url):
    """Aceita só http/https e recusa endereços de metadados de nuvem
    (169.254.x.x). Evita que uma conexão mal configurada seja usada para
    alcançar serviços internos sensíveis do servidor."""
    url = str(url or "").strip()
    partes = urllib.parse.urlparse(url)

    if partes.scheme not in ("http", "https") or not partes.hostname:
        raise ValueError("A URL precisa começar com http:// ou https://")

    if partes.hostname.lower() in ("metadata.google.internal", "metadata"):
        raise ValueError("Endereço não permitido.")

    try:
        enderecos = {i[4][0] for i in socket.getaddrinfo(partes.hostname, None)}
    except socket.gaierror:
        raise ValueError("Não foi possível encontrar esse endereço na internet.")

    for ip in enderecos:
        try:
            link_local = ipaddress.ip_address(ip.split("%")[0]).is_link_local
        except ValueError:
            continue
        if link_local:
            raise ValueError("Endereço não permitido.")
    return url


def _pedir_json(url, cabecalhos):
    """Faz um GET e devolve o JSON. Converte falhas em ERPErro."""
    requisicao = urllib.request.Request(url, headers=cabecalhos)
    try:
        with urllib.request.urlopen(requisicao, timeout=TEMPO_LIMITE) as resposta:
            return json.loads(resposta.read().decode("utf-8"))
    except urllib.error.HTTPError as erro:
        detalhe = ""
        try:
            corpo = json.loads(erro.read().decode("utf-8"))
            detalhe = corpo.get("message") or corpo.get("hint") or ""
        except Exception:
            pass
        if erro.code in (401, 403):
            raise ERPErro("O ERP recusou o acesso. Confira a chave/token e as permissões.")
        if erro.code == 404:
            raise ERPErro(
                "Endereço, tabela ou código não encontrado no ERP"
                + (f" ({detalhe})" if detalhe else "")
                + "."
            )
        raise ERPErro(
            f"O ERP recusou a consulta (erro {erro.code})"
            + (f": {detalhe}" if detalhe else "")
            + ". Confira os nomes de tabela e colunas."
        )
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as erro:
        raise ERPErro(f"Não foi possível falar com o ERP: {erro}")


# ------------------------------------------------------------
# Validação ao CADASTRAR uma conexão
# ------------------------------------------------------------

def _id(valor, nome, obrigatorio=False):
    valor = str(valor or "").strip()
    if not valor:
        if obrigatorio:
            raise ValueError(f"Preencha: {nome}.")
        return ""
    if not _IDENTIFICADOR.match(valor):
        raise ValueError(
            f"{nome}: use apenas letras, números e underline (sem espaços ou acentos)."
        )
    return valor


def _caminho(valor, nome, obrigatorio=False):
    valor = str(valor or "").strip()
    if not valor:
        if obrigatorio:
            raise ValueError(f"Preencha: {nome}.")
        return ""
    if not _CAMINHO_JSON.match(valor):
        raise ValueError(f"{nome}: use apenas letras, números, ponto e underline.")
    return valor


def validar_config(tipo, config):
    """Confere e limpa a configuração enviada pela tela. Levanta ValueError
    com mensagem em português se algo estiver errado."""
    config = config or {}

    if tipo == "supabase":
        url = str(config.get("url") or "").strip().rstrip("/")
        if url:
            validar_url_externa(url)
        limpa = {
            "url": url,
            "tabela": _id(config.get("tabela"), "Tabela", True),
            "col_codigo": _id(config.get("col_codigo"), "Coluna do código"),
            "col_codigo_barras": _id(config.get("col_codigo_barras"), "Coluna do código de barras"),
            "col_nome": _id(config.get("col_nome"), "Coluna do nome", True),
            "col_preco": _id(config.get("col_preco"), "Coluna do preço", True),
            "col_unidade": _id(config.get("col_unidade"), "Coluna da unidade"),
            "col_preco_de": _id(config.get("col_preco_de"), "Coluna do preço anterior"),
        }
        if not (limpa["col_codigo"] or limpa["col_codigo_barras"]):
            raise ValueError("Informe a coluna do código e/ou a do código de barras.")
        return limpa

    if tipo == "api":
        url = str(config.get("url") or "").strip()
        if "{codigo}" not in url:
            raise ValueError("A URL precisa conter {codigo}, por exemplo https://meu-erp.com/api/produtos/{codigo}")
        validar_url_externa(url.replace("{codigo}", "0"))
        return {
            "url": url,
            "campo_nome": _caminho(config.get("campo_nome") or "nome", "Campo do nome", True),
            "campo_unidade": _caminho(config.get("campo_unidade") or "unidade", "Campo da unidade"),
            "campo_preco": _caminho(config.get("campo_preco") or "preco", "Campo do preço", True),
            "campo_preco_de": _caminho(config.get("campo_preco_de"), "Campo do preço anterior"),
            "cabecalho": str(config.get("cabecalho") or "").strip()[:40],
            "prefixo": str(config.get("prefixo") or "")[:20],
        }

    raise ValueError("Escolha o tipo de conexão.")


# ------------------------------------------------------------
# TIPO "supabase": consulta a tabela pela API REST do Supabase
# ------------------------------------------------------------

def _base_e_chave_supabase(conexao):
    config = conexao.get("config") or {}
    segredos = conexao.get("segredos") or {}

    url = str(config.get("url") or "").strip().rstrip("/")
    if url:
        chave = str(segredos.get("chave") or "").strip()
        if not chave:
            raise ERPNaoConfigurado("Falta a chave do Supabase desse ERP.")
        try:
            validar_url_externa(url)
        except ValueError as erro:
            raise ERPNaoConfigurado(str(erro))
    else:
        # Mesmo Supabase deste sistema
        url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
        chave = os.environ.get("SUPABASE_KEY", "").strip()
        if not url or not chave:
            raise ERPNaoConfigurado(
                "Este sistema ainda não tem SUPABASE_URL/SUPABASE_KEY no .env."
            )
    return url, chave


def _cabecalhos_supabase(chave):
    return {
        "apikey": chave,
        "Authorization": f"Bearer {chave}",
        "Accept": "application/json",
    }


def _buscar_supabase(codigo, conexao):
    cfg = conexao.get("config") or {}
    url, chave = _base_e_chave_supabase(conexao)

    try:
        tabela = _id(cfg.get("tabela"), "Tabela", True)
        col_codigo = _id(cfg.get("col_codigo"), "Coluna do código")
        col_barras = _id(cfg.get("col_codigo_barras"), "Coluna do código de barras")
        col_nome = _id(cfg.get("col_nome"), "Coluna do nome", True)
        col_preco = _id(cfg.get("col_preco"), "Coluna do preço", True)
        col_unidade = _id(cfg.get("col_unidade"), "Coluna da unidade")
        col_preco_de = _id(cfg.get("col_preco_de"), "Coluna do preço anterior")
    except ValueError as erro:
        raise ERPNaoConfigurado(str(erro))

    if not (col_codigo or col_barras):
        raise ERPNaoConfigurado("Falta informar a coluna do código ou do código de barras.")

    # Procura pelo código interno OU pelo código de barras.
    filtros = [f"{c}.eq.{codigo}" for c in (col_codigo, col_barras) if c]
    parametros = {"select": "*", "limit": "1"}
    if len(filtros) == 1:
        parametros[col_codigo or col_barras] = f"eq.{codigo}"
    else:
        parametros["or"] = "(" + ",".join(filtros) + ")"

    endereco = f"{url}/rest/v1/{tabela}?" + urllib.parse.urlencode(parametros)
    linhas = _pedir_json(endereco, _cabecalhos_supabase(chave))

    if not isinstance(linhas, list) or not linhas:
        raise ProdutoNaoEncontrado(f"Código {codigo} não encontrado no cadastro.")

    linha = linhas[0]
    for coluna in (col_nome, col_preco):
        if coluna not in linha:
            raise ERPErro(f'A coluna "{coluna}" não existe na tabela "{tabela}". Confira a configuração.')

    return _montar_produto(
        codigo,
        linha.get(col_nome),
        linha.get(col_unidade) if col_unidade else "UN",
        linha.get(col_preco),
        linha.get(col_preco_de) if col_preco_de else "",
    )


def descobrir_estrutura(url, chave, tabela=""):
    """Ajuda a tela de cadastro: lista as tabelas e/ou as colunas de uma tabela.
    url/chave vazios = usa o Supabase deste sistema.
    Devolve {"tabelas": [...], "colunas": [...]}."""
    conexao = {"config": {"url": url}, "segredos": {"chave": chave}}
    base, chave_final = _base_e_chave_supabase(conexao)
    cabecalhos = _cabecalhos_supabase(chave_final)
    tabela = _id(tabela, "Tabela")

    resultado = {"tabelas": [], "colunas": []}
    erro_acesso = None

    # 1) Descrição (OpenAPI) que o Supabase expõe, quando disponível
    try:
        doc = _pedir_json(f"{base}/rest/v1/", cabecalhos)
        definicoes = doc.get("definitions") or {}
        resultado["tabelas"] = sorted(definicoes.keys())
        if tabela and tabela in definicoes:
            resultado["colunas"] = sorted((definicoes[tabela].get("properties") or {}).keys())
    except ERPErro as erro:
        # Chave recusada deve aparecer para o usuário; os outros casos
        # (Supabase que não expõe a descrição) seguem para a alternativa.
        if "recusou o acesso" in str(erro):
            erro_acesso = erro

    # 2) Alternativa: as colunas da primeira linha da tabela
    if tabela and not resultado["colunas"]:
        linhas = _pedir_json(f"{base}/rest/v1/{tabela}?select=*&limit=1", cabecalhos)
        if isinstance(linhas, list) and linhas:
            resultado["colunas"] = sorted(linhas[0].keys())

    if not resultado["tabelas"] and not resultado["colunas"]:
        if erro_acesso:
            raise erro_acesso
        raise ERPErro(
            "Não consegui listar automaticamente. Se a tabela está vazia ou o "
            "Supabase não expõe a lista, digite os nomes à mão."
        )
    return resultado


# ------------------------------------------------------------
# TIPO "api": o ERP responde JSON em uma URL
# ------------------------------------------------------------

def _buscar_api(codigo, conexao):
    cfg = conexao.get("config") or {}
    segredos = conexao.get("segredos") or {}

    modelo = str(cfg.get("url") or "").strip()
    if not modelo or "{codigo}" not in modelo:
        raise ERPNaoConfigurado(
            "A URL da API não está configurada (ela precisa conter {codigo})."
        )

    url = modelo.replace("{codigo}", urllib.parse.quote(codigo, safe=""))
    try:
        validar_url_externa(url)
    except ValueError as erro:
        raise ERPNaoConfigurado(str(erro))

    cabecalhos = {"Accept": "application/json"}
    token = str(segredos.get("token") or "").strip()
    if token:
        nome = str(cfg.get("cabecalho") or "").strip() or "Authorization"
        prefixo = cfg.get("prefixo")
        if prefixo in (None, "") and nome == "Authorization":
            prefixo = "Bearer "
        cabecalhos[nome] = f"{prefixo or ''}{token}"

    try:
        corpo = _pedir_json(url, cabecalhos)
    except ERPErro as erro:
        if "não encontrado" in str(erro):
            raise ProdutoNaoEncontrado(f"Código {codigo} não encontrado no cadastro.")
        raise

    # Alguns ERPs devolvem uma lista; usamos o primeiro item.
    if isinstance(corpo, list):
        if not corpo:
            raise ProdutoNaoEncontrado(f"Código {codigo} não encontrado no cadastro.")
        corpo = corpo[0]

    nome = _valor_por_caminho(corpo, cfg.get("campo_nome") or "nome")
    if not nome:
        raise ProdutoNaoEncontrado(f"Código {codigo} não encontrado no cadastro.")

    return _montar_produto(
        codigo,
        nome,
        _valor_por_caminho(corpo, cfg.get("campo_unidade") or "unidade") or "UN",
        _valor_por_caminho(corpo, cfg.get("campo_preco") or "preco"),
        _valor_por_caminho(corpo, cfg.get("campo_preco_de")),
    )


# ------------------------------------------------------------
# Conexão "padrão" vinda do .env (opcional)
# ------------------------------------------------------------

def conexao_do_ambiente():
    """Monta uma conexão a partir do .env (ERP_MODO) ou devolve None."""
    modo = os.environ.get("ERP_MODO", "").strip().lower()

    def e(nome):
        return os.environ.get(nome, "").strip()

    if modo == "supabase":
        return {
            "tipo": "supabase",
            "config": {
                "url": "",
                "tabela": e("ERP_TABELA"),
                "col_codigo": e("ERP_COL_CODIGO"),
                "col_codigo_barras": e("ERP_COL_CODIGO_BARRAS"),
                "col_nome": e("ERP_COL_NOME"),
                "col_preco": e("ERP_COL_PRECO"),
                "col_unidade": e("ERP_COL_UNIDADE"),
                "col_preco_de": e("ERP_COL_PRECO_DE"),
            },
            "segredos": {},
        }

    if modo == "api":
        return {
            "tipo": "api",
            "config": {
                "url": e("ERP_API_URL"),
                "campo_nome": e("ERP_CAMPO_NOME") or "nome",
                "campo_unidade": e("ERP_CAMPO_UNIDADE") or "unidade",
                "campo_preco": e("ERP_CAMPO_PRECO") or "preco",
                "campo_preco_de": e("ERP_CAMPO_PRECO_DE"),
                "cabecalho": e("ERP_API_CABECALHO"),
                "prefixo": os.environ.get("ERP_API_PREFIXO", ""),
            },
            "segredos": {"token": e("ERP_API_TOKEN")},
        }

    return None


# ------------------------------------------------------------
# FUNÇÃO PÚBLICA
# ------------------------------------------------------------

def buscar_produto(codigo, conexao=None):
    """Busca um produto no ERP descrito por `conexao`.
    Sem conexão, usa a do .env; se também não houver, levanta ERPNaoConfigurado."""
    codigo = normalizar_codigo(codigo)

    if conexao is None:
        conexao = conexao_do_ambiente()

    if conexao is None:
        raise ERPNaoConfigurado(
            "Nenhum ERP foi cadastrado ainda (tela Conexões de ERP)."
        )

    tipo = conexao.get("tipo")
    if tipo == "supabase":
        return _buscar_supabase(codigo, conexao)
    if tipo == "api":
        return _buscar_api(codigo, conexao)

    raise ERPNaoConfigurado("Tipo de conexão desconhecido.")
