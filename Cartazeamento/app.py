from flask import Flask, render_template, request, jsonify, send_file
from supabase import create_client
from dotenv import load_dotenv

from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen import canvas
from reportlab.lib import colors
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.lib.units import mm

import os
import io
import re
import math
import random
import hmac
import time
import base64
from datetime import datetime, timezone
import pymupdf
from PIL import Image

import erp
import central_auth


# ============================================================
# CONFIGURAÇÃO
# ============================================================

# Carrega as variáveis do arquivo .env quando ele existe.
# O aplicativo também pode abrir sem credenciais do Supabase; somente
# as rotas que dependem do banco ficarão indisponíveis até configurá-las.
load_dotenv()

app = Flask(__name__)

supabase_url = os.environ.get("SUPABASE_URL", "").strip()
supabase_key = os.environ.get("SUPABASE_KEY", "").strip()
supabase = None

if supabase_url and supabase_key:
    try:
        supabase = create_client(supabase_url, supabase_key)
    except Exception as erro:
        print("Aviso: não foi possível inicializar o Supabase:", erro)


# ============================================================
# PÁGINAS
# ============================================================

@app.route("/")
def home():
    return render_template("index.html")


@app.route("/editor")
def editor():
    return render_template("editor.html")


# ============================================================
# TESTE SUPABASE
# ============================================================

@app.route("/testar-conexao")
def testar_conexao():
    if supabase is None:
        return jsonify({
            "erro": "Supabase não configurado. Confira SUPABASE_URL e SUPABASE_KEY no arquivo .env."
        }), 503
    try:
        resultado = supabase.table("placas").select("*").execute()
        return jsonify(resultado.data)
    except Exception as erro:
        print("ERRO AO TESTAR SUPABASE:", erro)
        return jsonify({"erro": "Não foi possível consultar a tabela placas."}), 500


# ============================================================
# UTILITÁRIOS
# ============================================================

def limpar_preco(valor):
    if valor is None:
        return ""
    return str(valor).strip()


def formatar_preco(valor):
    valor = limpar_preco(valor)
    if not valor:
        return ""

    valor = re.sub(r"R\$\s*", "", valor)
    return f"R$ {valor}"


def converter_preco_numerico(valor):
    valor = limpar_preco(valor)

    if not valor:
        return None

    valor = re.sub(r"R\$\s*", "", valor)

    # Aceita 1.234,56 / 1234,56 / 1234.56
    if "," in valor:
        valor = valor.replace(".", "")
        valor = valor.replace(",", ".")
    else:
        partes = valor.split(".")
        if len(partes) > 2:
            valor = valor.replace(".", "")

    try:
        return float(valor)
    except (ValueError, TypeError):
        return None


def calcular_desconto(preco_de, preco_oferta):
    valor_de = converter_preco_numerico(preco_de)
    valor_oferta = converter_preco_numerico(preco_oferta)

    if (
        valor_de is None
        or valor_oferta is None
        or valor_de <= 0
        or valor_oferta <= 0
        or valor_oferta >= valor_de
    ):
        return None

    desconto = ((valor_de - valor_oferta) / valor_de) * 100
    return round(desconto)


def fator_escala(largura, altura):
    """Escala da placa em relação a uma folha A4 em pé (595 x 842 pt).

    Serve para que tamanhos "máximos" (selo, DE, etc.) cresçam junto com
    a placa em G, GG, XG, G horizontal... e diminuam em P e M.
    """
    return max(0.2, math.sqrt((largura * altura) / (595.0 * 842.0)))


def luminancia_cor(cor):
    return 0.2126 * cor.red + 0.7152 * cor.green + 0.0722 * cor.blue


def cor_contraste(cor_fundo):
    """Texto escuro sobre fundo claro e branco sobre fundo escuro."""
    if luminancia_cor(cor_fundo) > 0.6:
        return colors.HexColor("#171717")
    return colors.white


def ajustar_texto(c, texto, fonte, tamanho_maximo, largura_maxima):
    texto = str(texto or "").strip()

    if not texto:
        return 8

    tamanho = float(tamanho_maximo)

    while tamanho > 8:
        largura = stringWidth(texto, fonte, tamanho)

        if largura <= largura_maxima:
            return tamanho

        tamanho -= 1

    return 8


def texto_centralizado(c, texto, x, y, fonte, tamanho, cor):
    c.setFont(fonte, tamanho)
    c.setFillColor(cor)
    c.drawCentredString(x, y, texto)


def obter_unidade(produto):
    unidade = str(
        produto.get("unidade", "UN") or "UN"
    ).strip()

    return unidade.upper()


def obter_chamada(produto, padrao="OFERTA"):
    chamada = str(
        produto.get("chamada", padrao) or padrao
    ).strip()

    return chamada.upper()


def obter_edicao_elemento(edicao, nome):
    if not edicao:
        return None

    return (
        edicao
        .get("elementos", {})
        .get(nome)
    )


def elemento_visivel(edicao, nome):
    item = obter_edicao_elemento(edicao, nome)

    if item is None:
        return True

    return item.get("visivel", True)


def dimensoes_elemento_pdf(
    item,
    placa_x,
    placa_y,
    placa_largura,
    placa_altura,
    largura_padrao_percent=0,
    altura_padrao_percent=0
):
    """
    Converte os dados do editor HTML, cuja origem é o canto
    superior esquerdo, para coordenadas do ReportLab.

    Retorna:
        centro_x, topo_y, largura, altura
    """

    if not item:
        return None

    x_percent = float(
        item.get("xPercent", 0) or 0
    )

    y_percent = float(
        item.get("yPercent", 0) or 0
    )

    largura_percent = float(
        item.get(
            "larguraPercent",
            largura_padrao_percent
        ) or largura_padrao_percent
    )

    altura_percent = float(
        item.get(
            "alturaPercent",
            altura_padrao_percent
        ) or altura_padrao_percent
    )

    largura_elemento = (
        placa_largura
        * largura_percent
        / 100
    )

    altura_elemento = (
        placa_altura
        * altura_percent
        / 100
    )

    esquerda = (
        placa_x
        + placa_largura * x_percent / 100
    )

    topo = (
        placa_y
        + placa_altura
        - placa_altura * y_percent / 100
    )

    centro_x = esquerda + largura_elemento / 2

    return (
        centro_x,
        topo,
        largura_elemento,
        altura_elemento
    )


def tamanho_manual_elemento(item, altura_elemento, fator=0.80, minimo=8):
    if not item:
        return max(minimo, altura_elemento * fator)

    tamanho = item.get("fontSize")

    if tamanho is None or tamanho == "":
        tamanho = altura_elemento * fator

    try:
        return max(minimo, float(tamanho))
    except (ValueError, TypeError):
        return max(minimo, altura_elemento * fator)


# ============================================================
# QUEBRA INTELIGENTE DO NOME
# ============================================================

def quebrar_texto_duas_linhas(
    c,
    texto,
    fonte,
    tamanho,
    largura_maxima
):
    texto = str(texto or "").strip()

    if not texto:
        return [""]

    if stringWidth(texto, fonte, tamanho) <= largura_maxima:
        return [texto]

    palavras = texto.split()

    if len(palavras) == 1:
        return [texto]

    melhor_linha_1 = ""
    melhor_linha_2 = ""
    menor_diferenca = float("inf")

    for i in range(1, len(palavras)):
        linha_1 = " ".join(palavras[:i])
        linha_2 = " ".join(palavras[i:])

        largura_1 = stringWidth(
            linha_1, fonte, tamanho
        )

        largura_2 = stringWidth(
            linha_2, fonte, tamanho
        )

        if (
            largura_1 <= largura_maxima
            and largura_2 <= largura_maxima
        ):
            diferenca = abs(largura_1 - largura_2)

            if diferenca < menor_diferenca:
                menor_diferenca = diferenca
                melhor_linha_1 = linha_1
                melhor_linha_2 = linha_2

    if melhor_linha_1:
        return [
            melhor_linha_1,
            melhor_linha_2
        ]

    metade = max(1, len(palavras) // 2)

    return [
        " ".join(palavras[:metade]),
        " ".join(palavras[metade:])
    ]


def desenhar_produto(
    c,
    nome,
    centro_x,
    centro_y,
    largura_maxima,
    tamanho_maximo,
    cor
):
    nome = str(nome or "").strip()

    if not nome:
        return

    tamanho = float(tamanho_maximo)
    linhas = [nome]

    while tamanho > 8:
        linhas = quebrar_texto_duas_linhas(
            c,
            nome,
            "Helvetica-Bold",
            tamanho,
            largura_maxima
        )

        todas_cabem = True

        for linha in linhas:
            if stringWidth(
                linha,
                "Helvetica-Bold",
                tamanho
            ) > largura_maxima:
                todas_cabem = False
                break

        if todas_cabem:
            break

        tamanho -= 1

    espacamento = tamanho * 1.12

    if len(linhas) == 1:
        texto_centralizado(
            c,
            linhas[0],
            centro_x,
            centro_y,
            "Helvetica-Bold",
            tamanho,
            cor
        )
    else:
        texto_centralizado(
            c,
            linhas[0],
            centro_x,
            centro_y + espacamento / 2,
            "Helvetica-Bold",
            tamanho,
            cor
        )

        texto_centralizado(
            c,
            linhas[1],
            centro_x,
            centro_y - espacamento / 2,
            "Helvetica-Bold",
            tamanho,
            cor
        )


def desenhar_nome_zona(
    c,
    nome,
    centro_x,
    centro_y,
    largura_maxima,
    altura_zona,
    tamanho_maximo,
    cor
):
    """Desenha o nome centralizado (horizontal e vertical) dentro de uma zona.

    - Tenta uma linha; se o nome for longo, usa duas linhas.
    - O tamanho é calculado para caber na largura E na altura da zona.
    - centro_y é o CENTRO visual da zona (e não a linha de base do texto),
      por isso o nome fica no meio mesmo quando muda de 1 para 2 linhas.
    """
    nome = str(nome or "").strip()

    if not nome:
        return

    fonte = "Helvetica-Bold"
    entrelinha = 1.10
    tamanho_maximo = max(10.0, float(tamanho_maximo))
    # 8% de folga para o nome nunca encostar na observação ou nos filetes
    altura_zona = max(12.0, float(altura_zona)) * 0.92

    # --- uma linha ---
    s1 = min(tamanho_maximo, altura_zona * 0.82)
    largura_1 = stringWidth(nome, fonte, s1)
    if largura_1 > largura_maxima:
        s1 = s1 * largura_maxima / largura_1
    s1 = max(8.0, s1)

    # --- duas linhas ---
    linhas_2 = None
    s2 = 0.0
    if len(nome.split()) > 1:
        s2 = min(tamanho_maximo, altura_zona / (2 * entrelinha) * 0.98)
        while s2 >= 8:
            tentativa = quebrar_texto_duas_linhas(
                c, nome, fonte, s2, largura_maxima
            )
            if all(
                stringWidth(linha, fonte, s2) <= largura_maxima
                for linha in tentativa
            ):
                linhas_2 = tentativa
                break
            s2 -= 0.5

    # Prefere uma linha, a menos que duas linhas fiquem bem maiores.
    usar_duas = linhas_2 is not None and len(linhas_2) == 2 and s1 < s2 * 0.80

    if not usar_duas:
        texto_centralizado(
            c, nome, centro_x,
            centro_y - s1 * 0.36,
            fonte, s1, cor
        )
        return

    espacamento = s2 * entrelinha
    texto_centralizado(
        c, linhas_2[0], centro_x,
        centro_y + espacamento / 2 - s2 * 0.36,
        fonte, s2, cor
    )
    texto_centralizado(
        c, linhas_2[1], centro_x,
        centro_y - espacamento / 2 - s2 * 0.36,
        fonte, s2, cor
    )


# ============================================================
# OBSERVAÇÃO
# ============================================================

def desenhar_observacao(
    c,
    texto,
    centro_x,
    y,
    largura_maxima,
    tamanho_maximo,
    cor
):
    texto = str(texto or "").strip()

    if not texto:
        return

    tamanho = ajustar_texto(
        c,
        texto,
        "Helvetica",
        tamanho_maximo,
        largura_maxima
    )

    texto_centralizado(
        c,
        texto,
        centro_x,
        y,
        "Helvetica",
        tamanho,
        cor
    )


def desenhar_observacao_visual(
    c,
    texto,
    placa_x,
    placa_y,
    placa_largura,
    placa_altura,
    centro_x,
    posicao_y_automatica,
    tamanho_maximo,
    largura_maxima,
    cor,
    edicao=None
):
    texto = str(texto or "").strip()

    if not texto:
        return

    item = obter_edicao_elemento(
        edicao,
        "observacao"
    )

    if item is not None:
        if not item.get("visivel", True):
            return

        dados = dimensoes_elemento_pdf(
            item,
            placa_x,
            placa_y,
            placa_largura,
            placa_altura,
            largura_padrao_percent=70,
            altura_padrao_percent=6
        )

        centro_obs, topo_obs, largura_obs, altura_obs = dados

        tamanho = tamanho_manual_elemento(
            item,
            altura_obs,
            fator=0.80,
            minimo=8
        )

        # A largura escolhida no editor vira limite visual.
        tamanho = ajustar_texto(
            c,
            texto,
            "Helvetica",
            tamanho,
            max(20, largura_obs)
        )

        y_obs = topo_obs - tamanho

        texto_centralizado(
            c,
            texto,
            centro_obs,
            y_obs,
            "Helvetica",
            tamanho,
            cor
        )

        return

    desenhar_observacao(
        c,
        texto,
        centro_x,
        posicao_y_automatica,
        largura_maxima,
        tamanho_maximo,
        cor
    )


# ============================================================
# CHAMADA PROMOCIONAL
# ============================================================

def desenhar_chamada_visual(
    c,
    chamada,
    placa_x,
    placa_y,
    placa_largura,
    placa_altura,
    centro_x,
    posicao_y_automatica,
    tamanho_maximo,
    largura_maxima,
    cor,
    edicao=None
):
    chamada = str(chamada or "").strip()

    if not chamada:
        return

    item = obter_edicao_elemento(
        edicao,
        "chamada"
    )

    if item is not None:
        if not item.get("visivel", True):
            return

        dados = dimensoes_elemento_pdf(
            item,
            placa_x,
            placa_y,
            placa_largura,
            placa_altura,
            largura_padrao_percent=80,
            altura_padrao_percent=10
        )

        centro_chamada, topo_chamada, largura_chamada, altura_chamada = dados

        tamanho = tamanho_manual_elemento(
            item,
            altura_chamada,
            fator=0.80,
            minimo=8
        )

        tamanho = ajustar_texto(
            c,
            chamada,
            "Helvetica-Bold",
            tamanho,
            max(20, largura_chamada)
        )

        y_chamada = topo_chamada - tamanho

        texto_centralizado(
            c,
            chamada,
            centro_chamada,
            y_chamada,
            "Helvetica-Bold",
            tamanho,
            cor
        )

        return

    tamanho_chamada = ajustar_texto(
        c,
        chamada,
        "Helvetica-Bold",
        tamanho_maximo,
        largura_maxima
    )

    texto_centralizado(
        c,
        chamada,
        centro_x,
        posicao_y_automatica,
        "Helvetica-Bold",
        tamanho_chamada,
        cor
    )


# ============================================================
# NOME VISUAL
# ============================================================

def desenhar_nome_visual(
    c,
    nome,
    placa_x,
    placa_y,
    placa_largura,
    placa_altura,
    centro_x,
    posicao_y_automatica,
    tamanho_maximo,
    largura_maxima,
    cor,
    edicao=None,
    altura_zona=None
):
    nome = str(nome or "").strip()

    if not nome:
        return

    item = obter_edicao_elemento(
        edicao,
        "nome"
    )

    if item is not None:
        if not item.get("visivel", True):
            return

        dados = dimensoes_elemento_pdf(
            item,
            placa_x,
            placa_y,
            placa_largura,
            placa_altura,
            largura_padrao_percent=84,
            altura_padrao_percent=12
        )

        centro_nome, topo_nome, largura_nome, altura_nome = dados

        tamanho = tamanho_manual_elemento(
            item,
            altura_nome,
            fator=0.80,
            minimo=8
        )

        # O editor controla o tamanho; apenas reduzimos se o texto
        # não couber na largura visual escolhida.
        tamanho = ajustar_texto(
            c,
            nome,
            "Helvetica-Bold",
            tamanho,
            max(20, largura_nome)
        )

        # Para preservar o comportamento visual do editor, o nome
        # pode ocupar uma ou duas linhas.
        linhas = quebrar_texto_duas_linhas(
            c,
            nome,
            "Helvetica-Bold",
            tamanho,
            max(20, largura_nome)
        )

        espacamento = tamanho * 1.12

        if len(linhas) == 1:
            y_nome = topo_nome - tamanho

            texto_centralizado(
                c,
                linhas[0],
                centro_nome,
                y_nome,
                "Helvetica-Bold",
                tamanho,
                cor
            )
        else:
            centro_y = topo_nome - tamanho

            texto_centralizado(
                c,
                linhas[0],
                centro_nome,
                centro_y + espacamento / 2,
                "Helvetica-Bold",
                tamanho,
                cor
            )

            texto_centralizado(
                c,
                linhas[1],
                centro_nome,
                centro_y - espacamento / 2,
                "Helvetica-Bold",
                tamanho,
                cor
            )

        return

    # posicao_y_automatica = CENTRO da zona do nome.
    if altura_zona is None:
        altura_zona = placa_altura * 0.13

    desenhar_nome_zona(
        c,
        nome,
        centro_x,
        posicao_y_automatica,
        largura_maxima,
        altura_zona,
        tamanho_maximo * 1.30,
        cor
    )


# ============================================================
# PREÇO ANTIGO
# ============================================================

def desenhar_preco_antigo(
    c,
    texto,
    centro_x,
    y,
    tamanho,
    cor=colors.HexColor("#666666")
):
    if not texto:
        return

    texto = formatar_preco(texto)

    c.setFont(
        "Helvetica",
        tamanho
    )

    c.setFillColor(
        cor
    )

    largura_texto = stringWidth(
        texto,
        "Helvetica",
        tamanho
    )

    c.drawCentredString(
        centro_x,
        y,
        texto
    )

    c.saveState()

    c.setStrokeColor(cor)

    c.setLineWidth(
        max(
            0.8,
            tamanho * 0.055
        )
    )

    c.line(
        centro_x - largura_texto / 2,
        y + tamanho * 0.34,
        centro_x + largura_texto / 2,
        y + tamanho * 0.34
    )

    c.restoreState()


# ============================================================
# PREÇO PRINCIPAL
# ============================================================

def desenhar_preco_destaque(
    c,
    preco,
    centro_x,
    y,
    largura_maxima,
    altura_maxima,
    cor,
    tamanho_manual=None
):
    preco = str(preco or "").strip()

    if not preco:
        return None

    preco = (
        preco
        .replace("R$", "")
        .replace("r$", "")
        .strip()
    )

    try:
        if "," in preco:
            partes = preco.split(",")

            inteiro = re.sub(
                r"[^\d]",
                "",
                partes[0]
            )

            centavos = re.sub(
                r"[^\d]",
                "",
                partes[1]
            )[:2]
        else:
            partes = preco.split(".")

            if (
                len(partes) == 2
                and len(partes[1]) <= 2
            ):
                inteiro = re.sub(
                    r"[^\d]",
                    "",
                    partes[0]
                )

                centavos = re.sub(
                    r"[^\d]",
                    "",
                    partes[1]
                )[:2]
            else:
                inteiro = re.sub(
                    r"[^\d]",
                    "",
                    preco
                )

                centavos = "00"

    except Exception:
        return None

    if not inteiro:
        return None

    if not centavos:
        centavos = "00"

    centavos = centavos.ljust(2, "0")

    if tamanho_manual:
        tamanho_inteiro = float(tamanho_manual)
    else:
        tamanho_inteiro = min(
            altura_maxima * 5.4,
            largura_maxima * 0.58
        )

        tamanho_inteiro = max(
            34,
            tamanho_inteiro
        )

    tamanho_rs = tamanho_inteiro * 0.27
    tamanho_centavos = tamanho_inteiro * 0.46

    fonte_inteiro = "Helvetica-Bold"
    fonte_rs = "Helvetica-Bold"
    fonte_centavos = "Helvetica-Bold"

    largura_rs = stringWidth(
        "R$",
        fonte_rs,
        tamanho_rs
    )

    largura_inteiro = stringWidth(
        inteiro,
        fonte_inteiro,
        tamanho_inteiro
    )

    largura_centavos = stringWidth(
        "," + centavos,
        fonte_centavos,
        tamanho_centavos
    )

    espacamento_rs = tamanho_inteiro * 0.045
    espacamento_centavos = tamanho_inteiro * 0.035

    largura_total = (
        largura_rs
        + espacamento_rs
        + largura_inteiro
        + espacamento_centavos
        + largura_centavos
    )

    if not tamanho_manual:
        while (
            largura_total > largura_maxima
            and tamanho_inteiro > 18
        ):
            tamanho_inteiro *= 0.95

            tamanho_rs = tamanho_inteiro * 0.27
            tamanho_centavos = tamanho_inteiro * 0.46

            largura_rs = stringWidth(
                "R$",
                fonte_rs,
                tamanho_rs
            )

            largura_inteiro = stringWidth(
                inteiro,
                fonte_inteiro,
                tamanho_inteiro
            )

            largura_centavos = stringWidth(
                "," + centavos,
                fonte_centavos,
                tamanho_centavos
            )

            espacamento_rs = tamanho_inteiro * 0.045
            espacamento_centavos = tamanho_inteiro * 0.035

            largura_total = (
                largura_rs
                + espacamento_rs
                + largura_inteiro
                + espacamento_centavos
                + largura_centavos
            )

    x_inicio = (
        centro_x
        - largura_total / 2
    )

    c.setFillColor(cor)

    c.setFont(
        fonte_rs,
        tamanho_rs
    )

    c.drawString(
        x_inicio,
        y + tamanho_inteiro * 0.33,
        "R$"
    )

    x_inteiro = (
        x_inicio
        + largura_rs
        + espacamento_rs
    )

    c.setFont(
        fonte_inteiro,
        tamanho_inteiro
    )

    c.drawString(
        x_inteiro,
        y,
        inteiro
    )

    x_centavos = (
        x_inteiro
        + largura_inteiro
        + espacamento_centavos
    )

    c.setFont(
        fonte_centavos,
        tamanho_centavos
    )

    c.drawString(
        x_centavos,
        y + tamanho_inteiro * 0.35,
        "," + centavos
    )

    return {
        "tamanho_inteiro": tamanho_inteiro,
        "largura_total": largura_total,
        "x_inicio": x_inicio,
        "x_fim": x_inicio + largura_total,
        "y": y
    }


# ============================================================
# SELO
# ============================================================

def desenhar_selo_desconto(
    c,
    percentual,
    centro_x,
    centro_y,
    tamanho_base,
    cor_fundo,
    cor_texto=None,
    raio=None
):
    if percentual is None:
        return

    # O texto do selo sempre contrasta com a cor do selo
    # (evita selo branco com texto branco, que sumia no layout Vermelho).
    if cor_texto is None:
        cor_texto = cor_contraste(cor_fundo)

    texto = f"-{percentual}%"

    if raio is None:
        raio = max(
            14,
            tamanho_base * 0.70
        )

        raio = min(
            raio,
            35
        )

    c.saveState()

    c.setFillColor(cor_fundo)

    c.circle(
        centro_x,
        centro_y,
        raio,
        fill=1,
        stroke=0
    )

    c.setStrokeColor(cor_texto)

    c.setLineWidth(
        max(
            0.8,
            raio * 0.055
        )
    )

    c.circle(
        centro_x,
        centro_y,
        raio * 0.82,
        fill=0,
        stroke=1
    )

    tamanho = ajustar_texto(
        c,
        texto,
        "Helvetica-Bold",
        raio * 0.72,
        raio * 1.55
    )

    texto_centralizado(
        c,
        texto,
        centro_x,
        centro_y - tamanho * 0.35,
        "Helvetica-Bold",
        tamanho,
        cor_texto
    )

    c.restoreState()


# ============================================================
# BLOCO COMERCIAL DE PREÇO
# ============================================================

def _desenhar_bloco_preco_edicao(
    c, produto, centro_x, centro_y, largura, altura,
    cor_preco, cor_secundaria, cor_selo=None, edicao=None,
    placa_x=None, placa_y=None, placa_largura=None, placa_altura=None
):
    """Bloco de preço ANTIGO, usado apenas quando existe edição manual
    de posições (edicao["elementos"]). Mantido para compatibilidade.

    Bloco de preço padronizado.

    A composição foi reorganizada para manter DE acima do preço e POR
    alinhado horizontalmente ao preço, evitando que POR apareça acima.
    """
    preco_de = str(
        produto.get("preco_de") or produto.get("precoDe") or
        produto.get("preco_anterior") or produto.get("precoAnterior") or
        produto.get("de") or ""
    ).strip()
    preco_por = str(
        produto.get("preco_por") or produto.get("precoPor") or
        produto.get("preco_atual") or produto.get("precoAtual") or
        produto.get("por") or produto.get("preco") or ""
    ).strip()
    unidade = obter_unidade(produto) or "UN"
    cor_selo = cor_selo or cor_preco

    # -----------------------------
    # DE: sempre centralizado acima
    # -----------------------------
    edicao_de = obter_edicao_elemento(edicao, "de")
    if preco_de and not (edicao_de is not None and not edicao_de.get("visivel", True)):
        if edicao_de is not None and placa_largura and placa_altura:
            cx, topo, lw, ah = dimensoes_elemento_pdf(
                edicao_de, placa_x, placa_y, placa_largura, placa_altura,
                largura_padrao_percent=38, altura_padrao_percent=7
            )
            tam = tamanho_manual_elemento(edicao_de, ah, fator=0.65, minimo=8)
            y_de = topo - tam
        else:
            tam = max(12, min(20, largura * 0.040))
            cx = centro_x
            y_de = centro_y + altura * 0.28

        antigo = formatar_preco(preco_de)
        w_de = stringWidth("DE", "Helvetica-Bold", tam)
        w_old = stringWidth(antigo, "Helvetica", tam)
        gap = max(4, tam * 0.25)
        total = w_de + gap + w_old
        texto_centralizado(c, "DE", cx - total/2 + w_de/2, y_de,
                           "Helvetica-Bold", tam, cor_secundaria)
        texto_centralizado(c, antigo, cx + total/2 - w_old/2, y_de,
                           "Helvetica", tam, cor_secundaria)
        c.saveState()
        c.setStrokeColor(cor_secundaria)
        c.setLineWidth(max(0.8, tam * 0.055))
        c.line(cx + total/2 - w_old, y_de + tam*0.30,
               cx + total/2, y_de + tam*0.30)
        c.restoreState()

    # -----------------------------
    # PREÇO: centro inferior
    # -----------------------------
    preco_info = None
    edicao_preco = obter_edicao_elemento(edicao, "preco")
    if preco_por and not (edicao_preco is not None and not edicao_preco.get("visivel", True)):
        if edicao_preco is not None and placa_largura and placa_altura:
            cx, topo, lw, ah = dimensoes_elemento_pdf(
                edicao_preco, placa_x, placa_y, placa_largura, placa_altura,
                largura_padrao_percent=58, altura_padrao_percent=26
            )
            tam_manual = edicao_preco.get("fontSize")
            tam = max(18, float(tam_manual) * 1.3333) if tam_manual else max(34, ah * 0.80)
            y_preco = topo - tam
            largura_preco = max(40, lw)
            altura_preco = max(40, ah)
        else:
            cx = centro_x
            y_preco = centro_y - altura * 0.18
            largura_preco = largura * 0.76
            altura_preco = altura * 0.42
            tam = None

        preco_info = desenhar_preco_destaque(
            c, preco_por, cx, y_preco, largura_preco, altura_preco,
            cor_preco, tamanho_manual=tam
        )

    # -----------------------------
    # POR: alinhado à linha do preço
    # -----------------------------
    edicao_por = obter_edicao_elemento(edicao, "por")
    if preco_info and not (edicao_por is not None and not edicao_por.get("visivel", True)):
        if edicao_por is not None and placa_largura and placa_altura:
            cx, topo, lw, ah = dimensoes_elemento_pdf(
                edicao_por, placa_x, placa_y, placa_largura, placa_altura,
                largura_padrao_percent=16, altura_padrao_percent=8
            )
            tam_por = tamanho_manual_elemento(edicao_por, ah, fator=0.80, minimo=8)
            y_por = topo - tam_por
        else:
            tam_por = max(13, min(22, preco_info["tamanho_inteiro"] * 0.28))
            w_por = stringWidth("POR", "Helvetica-Bold", tam_por)
            cx = preco_info["x_inicio"] - max(8, preco_info["tamanho_inteiro"]*0.16) - w_por/2
            y_por = preco_info["y"] + preco_info["tamanho_inteiro"] * 0.08
            cx = max(centro_x - largura*0.45 + w_por/2, cx)

        texto_centralizado(c, "POR", cx, y_por,
                           "Helvetica-Bold", tam_por, cor_secundaria)

    # -----------------------------
    # UNIDADE: alinhada à direita do preço
    # -----------------------------
    edicao_unidade = obter_edicao_elemento(edicao, "unidade")
    if not (edicao_unidade is not None and not edicao_unidade.get("visivel", True)):
        if preco_info:
            tam_un = max(12, min(22, preco_info["tamanho_inteiro"] * 0.24))
            cx_un = preco_info["x_fim"] + preco_info["tamanho_inteiro"] * 0.04
            y_un = preco_info["y"] - preco_info["tamanho_inteiro"] * 0.02
        else:
            tam_un = max(12, largura * 0.035)
            cx_un = centro_x + largura*0.32
            y_un = centro_y - altura*0.15

        if edicao_unidade is not None and placa_largura and placa_altura:
            cx_un, topo_un, lw, ah = dimensoes_elemento_pdf(
                edicao_unidade, placa_x, placa_y, placa_largura, placa_altura,
                largura_padrao_percent=12, altura_padrao_percent=8
            )
            tam_un = tamanho_manual_elemento(edicao_unidade, ah, fator=0.80, minimo=8)
            y_un = topo_un - tam_un

        texto_centralizado(c, unidade, cx_un, y_un,
                           "Helvetica-Bold", tam_un, cor_secundaria)

    # -----------------------------
    # SELO
    # -----------------------------
    desconto = calcular_desconto(preco_de, preco_por)
    if desconto is not None:
        edicao_selo = obter_edicao_elemento(edicao, "selo")
        if edicao_selo is not None and not edicao_selo.get("visivel", True):
            return
        if edicao_selo is not None and placa_largura and placa_altura:
            sx, topo_s, lw, ah = dimensoes_elemento_pdf(
                edicao_selo, placa_x, placa_y, placa_largura, placa_altura,
                largura_padrao_percent=14, altura_padrao_percent=14
            )
            tam_s = max(14, min(lw, ah)/2)
            sy = topo_s - ah/2
        else:
            sx = centro_x + largura*0.36
            sy = centro_y + altura*0.06
            tam_s = max(20, min(42, altura*0.16))
        desenhar_selo_desconto(c, desconto, sx, sy, tam_s, cor_selo)


def separar_preco(preco):
    """Separa "14,99" em ("14", "99"). Retorna None se não houver preço."""
    preco = str(preco or "").replace("R$", "").replace("r$", "").strip()

    if not preco:
        return None

    try:
        if "," in preco:
            partes = preco.split(",")
            inteiro = re.sub(r"[^\d]", "", partes[0])
            centavos = re.sub(r"[^\d]", "", partes[1])[:2]
        else:
            partes = preco.split(".")
            if len(partes) == 2 and len(partes[1]) <= 2:
                inteiro = re.sub(r"[^\d]", "", partes[0])
                centavos = re.sub(r"[^\d]", "", partes[1])[:2]
            else:
                inteiro = re.sub(r"[^\d]", "", preco)
                centavos = "00"
    except Exception:
        return None

    if not inteiro:
        return None

    return inteiro, (centavos or "00").ljust(2, "0")


def desenhar_bloco_preco(
    c, produto, centro_x, centro_y, largura, altura,
    cor_preco, cor_secundaria, cor_selo=None, edicao=None,
    placa_x=None, placa_y=None, placa_largura=None, placa_altura=None
):
    """Bloco de preço (versão 2.1).

    Tudo é calculado DENTRO da caixa (centro_x, centro_y, largura, altura):

        +--------------------------------------------+
        |        DE R$ 19,90                  (-25%) |   faixa superior
        |  R$        ,99                             |
        |     14                                     |   preço grande
        |  POR       KG                              |
        +--------------------------------------------+

    - O preço cresce até ocupar a largura OU a altura disponível.
    - "R$" e "POR" ficam na coluna da esquerda; centavos e unidade na
      coluna da direita. Assim nada invade a área do número.
    - "DE" e o selo ficam numa faixa própria, sem encostar no preço.
    """
    if edicao and edicao.get("elementos"):
        return _desenhar_bloco_preco_edicao(
            c, produto, centro_x, centro_y, largura, altura,
            cor_preco, cor_secundaria, cor_selo, edicao,
            placa_x, placa_y, placa_largura, placa_altura
        )

    preco_de = str(
        produto.get("preco_de") or produto.get("precoDe") or
        produto.get("preco_anterior") or produto.get("precoAnterior") or
        produto.get("de") or ""
    ).strip()
    preco_por = str(
        produto.get("preco_por") or produto.get("precoPor") or
        produto.get("preco_atual") or produto.get("precoAtual") or
        produto.get("por") or produto.get("preco") or ""
    ).strip()
    unidade = obter_unidade(produto) or "UN"
    cor_selo = cor_selo or cor_preco

    f = fator_escala(
        placa_largura or largura / 0.9,
        placa_altura or altura / 0.45
    )

    # ----- área útil -----
    pad_x = largura * 0.035
    pad_y = altura * 0.07
    area_l = centro_x - largura / 2 + pad_x
    area_r = centro_x + largura / 2 - pad_x
    area_b = centro_y - altura / 2 + pad_y
    area_t = centro_y + altura / 2 - pad_y
    area_w = area_r - area_l
    area_h = area_t - area_b

    partes = separar_preco(preco_por)
    desconto = calcular_desconto(preco_de, preco_por) if partes else None

    # ----- faixa superior (DE + selo) -----
    tam_de = 0
    if preco_de:
        tam_de = max(9, min(area_h * 0.12, 34 * f))

    raio = 0
    if desconto is not None:
        raio = max(12, min(area_h * 0.15, area_w * 0.085, 36 * f))

    faixa = 0
    if preco_de:
        faixa = max(faixa, tam_de * 1.55)
    if raio:
        faixa = max(faixa, raio * 2)
    if faixa:
        faixa += area_h * 0.02

    regiao_b = area_b
    regiao_t = area_t - faixa
    regiao_h = max(10, regiao_t - regiao_b)

    # ----- DE (centralizado no topo) -----
    if preco_de:
        antigo = formatar_preco(preco_de)
        limite_de = area_w - (4 * raio if raio else area_w * 0.10)

        def medidas_de(tam):
            w_de = stringWidth("DE", "Helvetica-Bold", tam)
            w_old = stringWidth(antigo, "Helvetica", tam)
            gap = max(4, tam * 0.25)
            return w_de, w_old, gap, w_de + gap + w_old

        while tam_de > 7 and medidas_de(tam_de)[3] > limite_de:
            tam_de -= 0.5

        w_de, w_old, gap, total = medidas_de(tam_de)
        y_de = area_t - tam_de * 0.78

        texto_centralizado(
            c, "DE", centro_x - total / 2 + w_de / 2, y_de,
            "Helvetica-Bold", tam_de, cor_secundaria
        )
        texto_centralizado(
            c, antigo, centro_x + total / 2 - w_old / 2, y_de,
            "Helvetica", tam_de, cor_secundaria
        )

        c.saveState()
        c.setStrokeColor(cor_secundaria)
        c.setLineWidth(max(0.8, tam_de * 0.055))
        c.line(
            centro_x + total / 2 - w_old, y_de + tam_de * 0.30,
            centro_x + total / 2, y_de + tam_de * 0.30
        )
        c.restoreState()

    # ----- PREÇO PRINCIPAL -----
    if partes:
        inteiro, centavos = partes
        fonte = "Helvetica-Bold"

        K_RS = 0.25      # tamanho do R$ em relação ao número
        K_CENT = 0.44    # tamanho dos centavos
        K_POR = 0.19     # tamanho do POR
        K_UN = 0.19      # tamanho da unidade
        ALTURA_DIGITO = 0.718

        def larguras(s):
            w_int = stringWidth(inteiro, fonte, s)
            w_esq = max(
                stringWidth("R$", fonte, s * K_RS),
                stringWidth("POR", fonte, s * K_POR)
            )
            w_dir = max(
                stringWidth("," + centavos, fonte, s * K_CENT),
                stringWidth(unidade, fonte, s * K_UN)
            )
            g1 = s * 0.05
            g2 = s * 0.035
            return w_int, w_esq, w_dir, g1, g2, w_esq + g1 + w_int + g2 + w_dir

        # Tudo escala linearmente com s, então dá para calcular direto.
        total_unitario = larguras(1.0)[5]
        s_largura = area_w / total_unitario
        s_altura = regiao_h / (ALTURA_DIGITO + 0.03)
        s = max(10, min(s_largura, s_altura))

        w_int, w_esq, w_dir, g1, g2, total = larguras(s)

        x0 = centro_x - total / 2
        x_fim_esq = x0 + w_esq
        x_int = x_fim_esq + g1
        x_dir = x_int + w_int + g2

        h_digito = ALTURA_DIGITO * s
        y_base = regiao_b + (regiao_h - h_digito) / 2
        y_topo = y_base + h_digito

        tam_rs = s * K_RS
        tam_cent = s * K_CENT
        tam_por = s * K_POR
        tam_un = s * K_UN

        c.setFillColor(cor_preco)
        c.setFont(fonte, s)
        c.drawString(x_int, y_base, inteiro)

        # coluna esquerda: R$ em cima, POR embaixo (alinhados à direita)
        c.setFont(fonte, tam_rs)
        c.drawRightString(
            x_fim_esq, y_topo - ALTURA_DIGITO * tam_rs, "R$"
        )

        # coluna direita: centavos em cima, unidade embaixo
        c.setFont(fonte, tam_cent)
        c.drawString(
            x_dir, y_topo - ALTURA_DIGITO * tam_cent, "," + centavos
        )

        c.setFillColor(cor_secundaria)
        c.setFont(fonte, tam_por)
        c.drawRightString(x_fim_esq, y_base, "POR")

        c.setFont(fonte, tam_un)
        c.drawString(x_dir, y_base, unidade)

    # ----- SELO (canto superior direito da caixa) -----
    if desconto is not None and raio:
        desenhar_selo_desconto(
            c, desconto,
            area_r - raio, area_t - raio,
            raio, cor_selo, raio=raio
        )


# ============================================================
# LAYOUTS 2.0 — VAREJO / SUPERMERCADO
# ============================================================

def _desenhar_layout_varejo(
    c, produto, x, y, largura, altura, edicao=None,
    fundo="#ffffff", cabecalho="#d90416", faixa="#171717",
    area_preco="#ffd400", cor_preco="#d90416", cor_texto="#171717",
    cor_secundaria="#4b5563", cor_chamada="#ffffff", rodape=None,
    borda=None, cor_sec_preco=None
):
    nome = produto.get("nome", "").strip()
    chamada = obter_chamada(produto)
    observacao = produto.get("observacao", "").strip()
    cx = x + largura/2

    c.setFillColor(colors.HexColor(fundo))
    c.rect(x, y, largura, altura, fill=1, stroke=0)

    if borda:
        c.setStrokeColor(colors.HexColor(borda))
        c.setLineWidth(max(1, largura*0.003))
        c.rect(x+1, y+1, largura-2, altura-2, fill=0, stroke=1)

    # Cabeçalho forte, inspirado na placa da referência.
    c.setFillColor(colors.HexColor(cabecalho))
    c.rect(x, y+altura*0.84, largura, altura*0.16, fill=1, stroke=0)
    c.setFillColor(colors.HexColor(faixa))
    c.rect(x, y+altura*0.805, largura, altura*0.035, fill=1, stroke=0)

    desenhar_chamada_visual(
        c, chamada, x, y, largura, altura, cx,
        y+altura*0.887, max(18, largura*0.082), largura*0.90,
        colors.HexColor(cor_chamada), edicao
    )

    # Área do nome: sempre centralizada.
    desenhar_nome_visual(
        c, nome, x, y, largura, altura, cx,
        y+altura*0.715, max(18, largura*0.073), largura*0.84,
        colors.HexColor(cor_texto), edicao
    )

    desenhar_observacao_visual(
        c, observacao, x, y, largura, altura, cx,
        y+altura*0.625, max(9, largura*0.027), largura*0.72,
        colors.HexColor(cor_secundaria), edicao
    )

    # Separador limpo antes do bloco de preço.
    c.setFillColor(colors.HexColor(faixa))
    c.rect(x, y+altura*0.555, largura, altura*0.018, fill=1, stroke=0)

    # Caixa de preço bem definida; o POR fica na mesma linha do número.
    caixa_x = x + largura*0.045
    caixa_y = y + altura*0.075
    caixa_w = largura*0.91
    caixa_h = altura*0.45
    c.setFillColor(colors.HexColor(area_preco))
    c.roundRect(caixa_x, caixa_y, caixa_w, caixa_h, max(4, largura*0.012), fill=1, stroke=0)

    desenhar_bloco_preco(
        c, produto, cx, caixa_y+caixa_h*0.52,
        caixa_w, caixa_h, colors.HexColor(cor_preco),
        colors.HexColor(cor_sec_preco or cor_secundaria),
        colors.HexColor(cor_preco),
        edicao, placa_x=x, placa_y=y,
        placa_largura=largura, placa_altura=altura
    )

    if rodape:
        c.setFillColor(colors.HexColor(rodape))
        c.rect(x, y, largura, altura*0.045, fill=1, stroke=0)


def desenhar_layout_foto(c, produto, x, y, largura, altura, edicao=None):
    _desenhar_layout_varejo(
        c, produto, x, y, largura, altura, edicao,
        fundo="#ffffff", cabecalho="#d90416", faixa="#171717",
        area_preco="#ffe500", cor_preco="#e51b23", cor_texto="#171717",
        cor_secundaria="#333333", cor_chamada="#ffffff", rodape="#171717",
        borda="#dddddd"
    )


def desenhar_layout_amarelo_total(c, produto, x, y, largura, altura, edicao=None):
    _desenhar_layout_varejo(
        c, produto, x, y, largura, altura, edicao,
        fundo="#ffe500", cabecalho="#d90416", faixa="#171717",
        area_preco="#ffffff", cor_preco="#d90416", cor_texto="#171717",
        cor_secundaria="#3b3b3b", cor_chamada="#ffffff", rodape="#d90416",
        borda="#d2b800"
    )


def desenhar_layout_vermelho(c, produto, x, y, largura, altura, edicao=None):
    _desenhar_layout_varejo(
        c, produto, x, y, largura, altura, edicao,
        fundo="#ffffff", cabecalho="#c90000", faixa="#111111",
        area_preco="#c90000", cor_preco="#ffffff", cor_texto="#151515",
        cor_secundaria="#555555", cor_chamada="#ffffff", rodape="#111111",
        borda="#c90000", cor_sec_preco="#ffffff"
    )


def desenhar_layout_azul(c, produto, x, y, largura, altura, edicao=None):
    _desenhar_layout_varejo(
        c, produto, x, y, largura, altura, edicao,
        fundo="#f7f9fc", cabecalho="#0066cc", faixa="#111827",
        area_preco="#ffe500", cor_preco="#d90416", cor_texto="#101828",
        cor_secundaria="#475467", cor_chamada="#ffffff", rodape="#0066cc",
        borda="#d0d5dd"
    )


def desenhar_layout_preto(c, produto, x, y, largura, altura, edicao=None):
    _desenhar_layout_varejo(
        c, produto, x, y, largura, altura, edicao,
        fundo="#111111", cabecalho="#ffe500", faixa="#ffffff",
        area_preco="#ffe500", cor_preco="#d90416", cor_texto="#ffffff",
        cor_secundaria="#f2f2f2", cor_chamada="#111111", rodape="#ffe500",
        borda="#ffe500", cor_sec_preco="#171717"
    )


# LAYOUT 1 — VAREJO CLÁSSICO
# ============================================================

def desenhar_layout_classico(
    c, produto, x, y, largura, altura, edicao=None
):
    nome = produto.get("nome", "").strip()
    chamada = obter_chamada(produto)
    observacao = produto.get("observacao", "").strip()
    centro_x = x + largura / 2

    c.setFillColor(colors.white)
    c.rect(x, y, largura, altura, fill=1, stroke=0)

    c.setStrokeColor(colors.HexColor("#d9d9d9"))
    c.setLineWidth(max(1, largura * 0.004))
    c.rect(x, y, largura, altura, fill=0, stroke=1)

    c.setFillColor(colors.HexColor("#c90000"))
    c.rect(
        x, y + altura * 0.79,
        largura, altura * 0.16,
        fill=1, stroke=0
    )

    c.setFillColor(colors.HexColor("#ffd400"))
    c.rect(
        x, y + altura * 0.75,
        largura, altura * 0.04,
        fill=1, stroke=0
    )

    desenhar_chamada_visual(
        c,
        chamada,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.855,
        max(18, largura * 0.085),
        largura * 0.92,
        colors.white,
        edicao
    )

    desenhar_nome_visual(
        c,
        nome,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.66,
        max(18, largura * 0.075),
        largura * 0.84,
        colors.HexColor("#171717"),
        edicao
    )

    desenhar_observacao_visual(
        c,
        observacao,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.585,
        max(9, largura * 0.028),
        largura * 0.72,
        colors.HexColor("#666666"),
        edicao
    )

    c.setStrokeColor(colors.HexColor("#c90000"))
    c.setLineWidth(max(1, largura * 0.004))
    c.line(
        x + largura * 0.15,
        y + altura * 0.545,
        x + largura * 0.85,
        y + altura * 0.545
    )

    caixa_y = y + altura * 0.075
    caixa_w = largura * 0.86
    caixa_h = altura * 0.43

    desenhar_bloco_preco(
        c,
        produto,
        centro_x,
        caixa_y + caixa_h * 0.50,
        caixa_w,
        caixa_h,
        colors.HexColor("#c90000"),
        colors.HexColor("#666666"),
        colors.HexColor("#0057B8"),
        edicao,
        placa_x=x,
        placa_y=y,
        placa_largura=largura,
        placa_altura=altura
    )

    c.setFillColor(colors.HexColor("#c90000"))
    c.rect(
        x, y,
        largura, altura * 0.035,
        fill=1, stroke=0
    )


# ============================================================
# LAYOUT 2 — SUPER OFERTA
# ============================================================

def desenhar_layout_oferta(
    c, produto, x, y, largura, altura, edicao=None
):
    nome = produto.get("nome", "").strip()
    chamada = obter_chamada(produto)
    observacao = produto.get("observacao", "").strip()
    centro_x = x + largura / 2

    c.setFillColor(colors.white)
    c.rect(x, y, largura, altura, fill=1, stroke=0)

    c.setFillColor(colors.HexColor("#ffd400"))
    c.rect(
        x, y + altura * 0.76,
        largura, altura * 0.24,
        fill=1, stroke=0
    )

    c.setFillColor(colors.HexColor("#d90416"))
    c.rect(
        x, y + altura * 0.735,
        largura, altura * 0.025,
        fill=1, stroke=0
    )

    desenhar_chamada_visual(
        c, chamada,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.845,
        max(20, largura * 0.095),
        largura * 0.92,
        colors.HexColor("#171717"),
        edicao
    )

    desenhar_nome_visual(
        c, nome,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.665,
        max(18, largura * 0.075),
        largura * 0.84,
        colors.HexColor("#171717"),
        edicao
    )

    desenhar_observacao_visual(
        c, observacao,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.585,
        max(10, largura * 0.030),
        largura * 0.74,
        colors.HexColor("#666666"),
        edicao
    )

    c.setStrokeColor(colors.HexColor("#ffd400"))
    c.setLineWidth(max(1, largura * 0.004))
    c.line(
        x + largura * 0.16,
        y + altura * 0.545,
        x + largura * 0.84,
        y + altura * 0.545
    )

    caixa_y = y + altura * 0.115
    caixa_w = largura * 0.88
    caixa_h = altura * 0.42

    desenhar_bloco_preco(
        c, produto,
        centro_x,
        caixa_y + caixa_h * 0.50,
        caixa_w,
        caixa_h,
        colors.HexColor("#d90416"),
        colors.HexColor("#555555"),
        colors.HexColor("#0057B8"),
        edicao,
        placa_x=x,
        placa_y=y,
        placa_largura=largura,
        placa_altura=altura
    )

    c.setFillColor(colors.HexColor("#171717"))
    c.rect(
        x, y,
        largura, altura * 0.08,
        fill=1, stroke=0
    )

    texto_centralizado(
        c,
        "APROVEITE!",
        centro_x,
        y + altura * 0.035,
        "Helvetica-Bold",
        max(10, largura * 0.040),
        colors.white
    )


# ============================================================
# LAYOUT 3 — MODERNO
# ============================================================

def desenhar_layout_moderno(
    c, produto, x, y, largura, altura, edicao=None
):
    nome = produto.get("nome", "").strip()
    chamada = obter_chamada(produto)
    observacao = produto.get("observacao", "").strip()
    centro_x = x + largura / 2

    c.setFillColor(colors.HexColor("#f4f7fb"))
    c.rect(x, y, largura, altura, fill=1, stroke=0)

    c.setFillColor(colors.HexColor("#0066cc"))
    c.rect(
        x, y + altura * 0.84,
        largura, altura * 0.16,
        fill=1, stroke=0
    )

    c.setFillColor(colors.HexColor("#ff7a00"))
    c.rect(
        x, y + altura * 0.825,
        largura, altura * 0.015,
        fill=1, stroke=0
    )

    desenhar_chamada_visual(
        c, chamada,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.895,
        max(18, largura * 0.085),
        largura * 0.90,
        colors.white,
        edicao
    )

    desenhar_nome_visual(
        c, nome,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.715,
        max(18, largura * 0.078),
        largura * 0.84,
        colors.HexColor("#171717"),
        edicao
    )

    desenhar_observacao_visual(
        c, observacao,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.625,
        max(10, largura * 0.030),
        largura * 0.76,
        colors.HexColor("#667085"),
        edicao
    )

    c.setStrokeColor(colors.HexColor("#d7dee8"))
    c.setLineWidth(max(1, largura * 0.003))
    c.line(
        x + largura * 0.15,
        y + altura * 0.575,
        x + largura * 0.85,
        y + altura * 0.575
    )

    c.setFillColor(colors.HexColor("#ff7a00"))
    c.rect(
        centro_x - largura * 0.07,
        y + altura * 0.568,
        largura * 0.14,
        altura * 0.014,
        fill=1, stroke=0
    )

    caixa_y = y + altura * 0.105
    caixa_w = largura * 0.90
    caixa_h = altura * 0.44

    desenhar_bloco_preco(
        c, produto,
        centro_x,
        caixa_y + caixa_h * 0.50,
        caixa_w,
        caixa_h,
        colors.HexColor("#0066cc"),
        colors.HexColor("#667085"),
        colors.HexColor("#ff7a00"),
        edicao,
        placa_x=x,
        placa_y=y,
        placa_largura=largura,
        placa_altura=altura
    )

    c.setFillColor(colors.HexColor("#ff7a00"))
    c.rect(
        x, y,
        largura, altura * 0.035,
        fill=1, stroke=0
    )


# ============================================================
# LAYOUT 4 — PREMIUM
# ============================================================

def desenhar_layout_premium(
    c, produto, x, y, largura, altura, edicao=None
):
    nome = produto.get("nome", "").strip()
    chamada = obter_chamada(produto)
    observacao = produto.get("observacao", "").strip()
    centro_x = x + largura / 2

    c.setFillColor(colors.HexColor("#111827"))
    c.rect(x, y, largura, altura, fill=1, stroke=0)

    c.setStrokeColor(colors.HexColor("#8f7425"))
    c.setLineWidth(max(1, largura * 0.003))
    c.rect(
        x + largura * 0.012,
        y + altura * 0.012,
        largura * 0.976,
        altura * 0.976,
        fill=0, stroke=1
    )

    c.setStrokeColor(colors.HexColor("#d4af37"))
    c.setLineWidth(max(0.8, largura * 0.002))
    c.rect(
        x + largura * 0.025,
        y + altura * 0.025,
        largura * 0.95,
        altura * 0.95,
        fill=0, stroke=1
    )

    c.setFillColor(colors.HexColor("#d4af37"))
    c.rect(
        centro_x - largura * 0.16,
        y + altura * 0.865,
        largura * 0.32,
        altura * 0.008,
        fill=1, stroke=0
    )

    desenhar_chamada_visual(
        c, chamada,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.805,
        max(18, largura * 0.080),
        largura * 0.88,
        colors.HexColor("#d4af37"),
        edicao
    )

    desenhar_nome_visual(
        c, nome,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.675,
        max(18, largura * 0.078),
        largura * 0.82,
        colors.white,
        edicao
    )

    desenhar_observacao_visual(
        c, observacao,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.595,
        max(10, largura * 0.028),
        largura * 0.72,
        colors.HexColor("#c5cad3"),
        edicao
    )

    c.setStrokeColor(colors.HexColor("#4b5563"))
    c.setLineWidth(max(0.8, largura * 0.002))
    c.line(
        x + largura * 0.16,
        y + altura * 0.555,
        x + largura * 0.84,
        y + altura * 0.555
    )

    c.setFillColor(colors.HexColor("#d4af37"))
    c.rect(
        centro_x - largura * 0.055,
        y + altura * 0.548,
        largura * 0.11,
        altura * 0.010,
        fill=1, stroke=0
    )

    caixa_y = y + altura * 0.105
    caixa_w = largura * 0.88
    caixa_h = altura * 0.43

    desenhar_bloco_preco(
        c, produto,
        centro_x,
        caixa_y + caixa_h * 0.50,
        caixa_w,
        caixa_h,
        colors.HexColor("#d4af37"),
        colors.HexColor("#c5cad3"),
        colors.HexColor("#d4af37"),
        edicao,
        placa_x=x,
        placa_y=y,
        placa_largura=largura,
        placa_altura=altura
    )

    c.setFillColor(colors.HexColor("#d4af37"))
    c.rect(
        centro_x - largura * 0.12,
        y + altura * 0.045,
        largura * 0.24,
        altura * 0.008,
        fill=1, stroke=0
    )


# ============================================================
# LAYOUT 5 — IMPACTO
# ============================================================

def desenhar_layout_impacto(
    c, produto, x, y, largura, altura, edicao=None
):
    nome = produto.get("nome", "").strip()
    chamada = obter_chamada(produto)
    observacao = produto.get("observacao", "").strip()
    centro_x = x + largura / 2

    c.setFillColor(colors.white)
    c.rect(x, y, largura, altura, fill=1, stroke=0)

    c.setFillColor(colors.HexColor("#d90416"))
    c.rect(
        x, y + altura * 0.75,
        largura, altura * 0.25,
        fill=1, stroke=0
    )

    c.setFillColor(colors.HexColor("#171717"))
    c.rect(
        x, y + altura * 0.725,
        largura, altura * 0.025,
        fill=1, stroke=0
    )

    desenhar_chamada_visual(
        c, chamada,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.845,
        max(20, largura * 0.095),
        largura * 0.92,
        colors.white,
        edicao
    )

    desenhar_nome_visual(
        c, nome,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.665,
        max(18, largura * 0.080),
        largura * 0.84,
        colors.HexColor("#171717"),
        edicao
    )

    desenhar_observacao_visual(
        c, observacao,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.585,
        max(10, largura * 0.030),
        largura * 0.76,
        colors.HexColor("#555555"),
        edicao
    )

    c.setStrokeColor(colors.HexColor("#d90416"))
    c.setLineWidth(max(1.5, largura * 0.005))
    c.line(
        x + largura * 0.12,
        y + altura * 0.545,
        x + largura * 0.88,
        y + altura * 0.545
    )

    caixa_y = y + altura * 0.105
    caixa_w = largura * 0.90
    caixa_h = altura * 0.44

    desenhar_bloco_preco(
        c, produto,
        centro_x,
        caixa_y + caixa_h * 0.50,
        caixa_w,
        caixa_h,
        colors.HexColor("#d90416"),
        colors.HexColor("#555555"),
        colors.HexColor("#ffd400"),
        edicao,
        placa_x=x,
        placa_y=y,
        placa_largura=largura,
        placa_altura=altura
    )

    c.setFillColor(colors.HexColor("#171717"))
    c.rect(
        x, y,
        largura, altura * 0.075,
        fill=1, stroke=0
    )

    texto_centralizado(
        c,
        "APROVEITE!",
        centro_x,
        y + altura * 0.030,
        "Helvetica-Bold",
        max(10, largura * 0.042),
        colors.white
    )

    c.setFillColor(colors.HexColor("#ffd400"))

    c.rect(
        x + largura * 0.08,
        y + altura * 0.075,
        largura * 0.16,
        altura * 0.012,
        fill=1, stroke=0
    )

    c.rect(
        x + largura * 0.76,
        y + altura * 0.075,
        largura * 0.16,
        altura * 0.012,
        fill=1, stroke=0
    )


# ============================================================
# LAYOUT 11 — PADRÃO
# Folha toda amarela, chamada promocional preta e todo o resto
# (nome, observação, DE, POR, preço, unidade, selo e filetes) vermelho.
# ============================================================

def desenhar_layout_padrao(
    c, produto, x, y, largura, altura, edicao=None
):
    nome = produto.get("nome", "").strip()
    chamada = obter_chamada(produto)
    observacao = produto.get("observacao", "").strip()
    centro_x = x + largura / 2

    amarelo = colors.HexColor("#ffe500")
    vermelho = colors.HexColor("#d90416")
    preto = colors.HexColor("#111111")

    # Fundo amarelo em toda a folha
    c.setFillColor(amarelo)
    c.rect(x, y, largura, altura, fill=1, stroke=0)

    # Chamada promocional em PRETO (sem faixa de cor atrás)
    tamanho_chamada = min(largura * 0.115, altura * 0.085)
    desenhar_chamada_visual(
        c, chamada,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.885,
        max(18, tamanho_chamada),
        largura * 0.90,
        preto,
        edicao
    )

    # Filetes vermelhos abaixo da chamada
    c.setFillColor(vermelho)
    c.rect(
        x + largura * 0.07, y + altura * 0.845,
        largura * 0.86, altura * 0.011,
        fill=1, stroke=0
    )
    c.rect(
        x + largura * 0.07, y + altura * 0.832,
        largura * 0.86, altura * 0.004,
        fill=1, stroke=0
    )

    # Nome em vermelho, centralizado na zona própria
    desenhar_nome_visual(
        c, nome,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.725,
        max(18, largura * 0.080),
        largura * 0.86,
        vermelho,
        edicao,
        altura_zona=altura * 0.14
    )

    desenhar_observacao_visual(
        c, observacao,
        x, y, largura, altura,
        centro_x,
        y + altura * 0.625,
        max(10, largura * 0.030),
        largura * 0.76,
        vermelho,
        edicao
    )

    # Filete separador antes do preço
    c.setFillColor(vermelho)
    c.rect(
        x + largura * 0.07, y + altura * 0.565,
        largura * 0.86, altura * 0.006,
        fill=1, stroke=0
    )

    # Preço em vermelho direto sobre o amarelo (sem caixa)
    caixa_y = y + altura * 0.075
    caixa_w = largura * 0.92
    caixa_h = altura * 0.47

    desenhar_bloco_preco(
        c, produto,
        centro_x,
        caixa_y + caixa_h * 0.50,
        caixa_w,
        caixa_h,
        vermelho,
        vermelho,
        vermelho,
        edicao,
        placa_x=x,
        placa_y=y,
        placa_largura=largura,
        placa_altura=altura
    )

    c.setFillColor(vermelho)
    c.rect(x, y, largura, altura * 0.035, fill=1, stroke=0)


# ============================================================
# LAYOUT — MODELO À MÃO
# Imita a placa pintada à mão com caneta (posca) da foto de referência:
#   - fundo amarelo com "explosão" amarela e raios laranja atrás do preço
#   - chamada (OFERTA) numa moldura preta com fundo laranja pincelado
#   - nome em letra de forma preta, inclinada, e linha com a unidade no meio
#   - preço vermelho "gordinho" com borda escura e brilho branco; centavos
#     menores e elevados, com um traço (barra) embaixo
# Tudo é desenhado em vetor (ReportLab), então não depende de imagem nem de
# fonte extra, e é recortado dentro da placa (não invade a placa vizinha).
# ============================================================

def _mao_estrela(cx, cy, rx, ry, pontas, interno, giro, variacao, aleatorio):
    """Pontos de uma 'explosão' em forma de estrela achatada (elipse)."""
    pontos = []
    for i in range(pontas * 2):
        angulo = giro + math.pi * i / pontas
        fator = 1.0 if i % 2 == 0 else interno
        fator *= 1.0 + aleatorio.uniform(-variacao, variacao)
        pontos.append((
            cx + rx * fator * math.cos(angulo),
            cy + ry * fator * math.sin(angulo)
        ))
    return pontos


def _mao_poligono(c, pontos):
    caminho = c.beginPath()
    caminho.moveTo(*pontos[0])
    for ponto in pontos[1:]:
        caminho.lineTo(*ponto)
    caminho.close()
    c.drawPath(caminho, fill=1, stroke=0)


def _mao_fundo_explosao(c, x, y, largura, altura, escala):
    """Explosão amarela com raios laranja (parte de baixo, atrás do preço)."""
    aleatorio = random.Random(11)  # semente fixa: o desenho é sempre igual

    cx = x + largura * 0.50
    cy = y + altura * 0.275
    rx = largura * 0.47
    ry = altura * 0.255
    pontas = 11
    giro = math.pi / 2 / pontas

    # base laranja (maior que a explosão amarela)
    c.saveState()
    c.setFillColor(colors.HexColor("#ffa200"))
    c.setFillAlpha(0.92)
    _mao_poligono(c, _mao_estrela(cx, cy, rx * 1.50, ry * 1.42, pontas, 0.78, giro, 0.05, aleatorio))
    c.restoreState()

    # pinceladas laranja saindo da borda da explosão
    cores = ["#ff8a00", "#ff9e00", "#ffb000", "#f57300", "#ffa726", "#ff6f00"]
    c.saveState()
    c.setLineCap(1)
    total = 280
    for i in range(total):
        angulo = 2 * math.pi * i / total + aleatorio.uniform(-0.010, 0.010)
        inicio = aleatorio.uniform(0.80, 0.98)
        fim = aleatorio.uniform(1.10, 1.52)
        c.setStrokeColor(colors.HexColor(aleatorio.choice(cores)))
        c.setStrokeAlpha(aleatorio.uniform(0.50, 0.90))
        c.setLineWidth(aleatorio.uniform(1.0, 4.2) * escala)
        c.line(
            cx + rx * inicio * math.cos(angulo), cy + ry * inicio * math.sin(angulo),
            cx + rx * fim * math.cos(angulo), cy + ry * fim * math.sin(angulo)
        )
    c.restoreState()

    # explosão amarela por cima
    c.setFillColor(colors.HexColor("#ffe600"))
    _mao_poligono(c, _mao_estrela(cx, cy, rx, ry, pontas, 0.82, giro, 0.04, aleatorio))


def _mao_texto(
    c, texto, cx, y, fonte, tamanho, cor, cor_traco=None, espessura=0.0,
    inclinacao=0.0, dx=0.0, dy=0.0, modo=None
):
    """Escreve texto centralizado em cx, com inclinação (itálico falso),
    contorno opcional e modo de renderização opcional (0 preenche, 1 contorna,
    2 os dois, 7 recorta)."""
    largura = stringWidth(texto, fonte, tamanho)

    c.saveState()
    c.translate(cx, y)
    if inclinacao:
        c.transform(1, 0, math.tan(math.radians(inclinacao)), 1, 0, 0)

    objeto = c.beginText(-largura / 2.0 + dx, dy)
    objeto.setFont(fonte, tamanho)
    if modo is None:
        modo = 2 if (cor_traco is not None and espessura > 0) else 0
    objeto.setTextRenderMode(modo)
    objeto.textOut(texto)

    c.setFillColor(cor)
    if cor_traco is not None:
        c.setStrokeColor(cor_traco)
        c.setLineWidth(max(espessura, 0.01))
        c.setLineJoin(1)
        c.setLineCap(1)
    c.drawText(objeto)
    c.restoreState()


def _mao_texto_bolha(c, texto, cx, y, tamanho):
    """Número vermelho 'gordinho', com borda escura e brilho branco
    (efeito de caneta posca)."""
    fonte = "Helvetica-Bold"
    largura = stringWidth(texto, fonte, tamanho)
    vinho = colors.HexColor("#5a0007")
    vermelho = colors.HexColor("#c4060f")

    # 1) borda escura grossa  2) corpo vermelho um pouco menos grosso
    _mao_texto(c, texto, cx, y, fonte, tamanho, vinho, vinho, tamanho * 0.115)
    _mao_texto(c, texto, cx, y, fonte, tamanho, vermelho, vermelho, tamanho * 0.055)

    # 3) brilho: recorta no formato do texto e passa um contorno deslocado
    c.saveState()
    c.translate(cx, y)
    clip = c.beginText(-largura / 2.0, 0)
    clip.setFont(fonte, tamanho)
    clip.setTextRenderMode(7)
    clip.textOut(texto)
    c.drawText(clip)

    c.setLineCap(1)
    c.setLineJoin(1)

    # sombra interna escura (lado oposto ao brilho)
    c.setStrokeColor(colors.HexColor("#8a0009"))
    c.setStrokeAlpha(0.55)
    c.setLineWidth(tamanho * 0.030)
    sombra = c.beginText(-largura / 2.0 - tamanho * 0.045, tamanho * 0.045)
    sombra.setFont(fonte, tamanho)
    sombra.setTextRenderMode(1)
    sombra.textOut(texto)
    c.drawText(sombra)

    # filete branco quebrado (parece pincelada de brilho), só no lado
    # superior esquerdo de cada número, como no desenho à mão
    c.saveState()
    metade = c.beginPath()
    margem = tamanho * 0.2
    metade.moveTo(-largura / 2.0 - margem, -tamanho * 0.12)
    metade.lineTo(-largura / 2.0 - margem, tamanho * 0.90)
    metade.lineTo(largura / 2.0 + margem, tamanho * 0.90)
    metade.close()
    c.clipPath(metade, stroke=0, fill=0)
    c.setStrokeColor(colors.white)
    c.setStrokeAlpha(0.95)
    c.setLineWidth(tamanho * 0.030)
    c.setDash([tamanho * 0.55, tamanho * 0.11])
    brilho = c.beginText(-largura / 2.0 + tamanho * 0.055, -tamanho * 0.055)
    brilho.setFont(fonte, tamanho)
    brilho.setTextRenderMode(1)
    brilho.textOut(texto)
    c.drawText(brilho)
    c.restoreState()
    c.restoreState()


def _mao_barra_bolha(c, x1, x2, y, espessura):
    """Traço (barra) vermelho 'gordinho' com borda escura e brilho."""
    raio = espessura / 2.0
    vinho = colors.HexColor("#5a0007")
    vermelho = colors.HexColor("#c4060f")

    c.saveState()
    c.setFillColor(vinho)
    c.roundRect(x1 - espessura * 0.10, y - espessura * 0.10,
                (x2 - x1) + espessura * 0.20, espessura * 1.20, raio * 1.2, fill=1, stroke=0)
    c.setFillColor(vermelho)
    c.roundRect(x1, y, x2 - x1, espessura, raio, fill=1, stroke=0)
    c.setStrokeColor(colors.white)
    c.setLineCap(1)
    c.setLineWidth(espessura * 0.16)
    c.setDash([espessura * 1.6, espessura * 0.35])
    c.line(x1 + espessura * 0.55, y + espessura * 0.72, x2 - espessura * 0.55, y + espessura * 0.72)
    c.restoreState()


def _mao_moldura_chamada(c, chamada, centro_x, base_y, altura_moldura, largura_max, escala):
    """'OFERTA' dentro de uma moldura preta com fundo laranja pincelado."""
    fonte = "Helvetica-Bold"
    aleatorio = random.Random(5)

    tamanho = altura_moldura * 0.66
    folga = 0.90
    largura_texto = stringWidth(chamada, fonte, tamanho)
    if largura_texto + folga * tamanho > largura_max:
        tamanho = largura_max / (largura_texto / tamanho + folga)
        largura_texto = stringWidth(chamada, fonte, tamanho)

    fw = largura_texto + folga * tamanho
    fh = altura_moldura
    fx = centro_x - fw / 2.0
    fy = base_y

    # sombra preta (dá o ar de moldura grossa embaixo e à direita)
    c.setFillColor(colors.black)
    c.rect(fx + fw * 0.012, fy - fh * 0.085, fw, fh, fill=1, stroke=0)

    # fundo laranja
    c.setFillColor(colors.HexColor("#ff9a00"))
    c.rect(fx, fy, fw, fh, fill=1, stroke=0)

    # pinceladas dentro da moldura
    c.saveState()
    caminho = c.beginPath()
    caminho.rect(fx, fy, fw, fh)
    c.clipPath(caminho, stroke=0, fill=0)
    c.setLineCap(1)
    for _ in range(70):
        px = fx + aleatorio.uniform(-0.05, 1.05) * fw
        c.setStrokeColor(colors.HexColor(aleatorio.choice(["#ffb800", "#ffc400", "#ff7a00", "#ff8a00"])))
        c.setStrokeAlpha(aleatorio.uniform(0.35, 0.8))
        c.setLineWidth(aleatorio.uniform(0.8, 3.2) * escala)
        c.line(px, fy - fh * 0.05, px + fw * aleatorio.uniform(0.02, 0.10), fy + fh * 1.05)
    c.restoreState()

    # contorno preto "pintado": linhas com sobra e espessuras diferentes
    c.saveState()
    c.setStrokeColor(colors.black)
    c.setLineCap(1)
    c.setLineJoin(1)
    c.setLineWidth(4.4 * escala)
    c.line(fx - fw * 0.018, fy + fh, fx + fw * 1.004, fy + fh * 1.02)          # topo
    c.setLineWidth(5.2 * escala)
    c.line(fx + fw * 1.004, fy + fh * 1.02, fx + fw * 0.994, fy - fh * 0.06)    # direita
    c.setLineWidth(5.8 * escala)
    c.line(fx + fw * 1.006, fy - fh * 0.045, fx - fw * 0.004, fy + fh * 0.01)   # base
    c.setLineWidth(3.6 * escala)
    c.line(fx - fw * 0.010, fy + fh * 1.0, fx + fw * 0.004, fy + fh * 0.30)     # esquerda (aberta embaixo)
    c.restoreState()

    # texto vermelho com contorno escuro fino, levemente inclinado
    _mao_texto(
        c, chamada, centro_x, fy + fh * 0.5 - tamanho * 0.36,
        fonte, tamanho, colors.HexColor("#d40000"),
        colors.HexColor("#3a0000"), tamanho * 0.045, inclinacao=9
    )


def _mao_nome(c, nome, centro_x, centro_y, largura_max, altura_zona, tamanho_maximo):
    """Nome em letra de forma preta inclinada, em 1 ou 2 linhas,
    centralizado na zona (horizontal e vertical)."""
    nome = str(nome or "").strip().upper()
    if not nome:
        return

    fonte = "Helvetica-Bold"
    entrelinha = 1.06
    largura_max *= 0.95                      # folga para a inclinação
    altura_zona *= 0.94

    # uma linha
    s1 = min(tamanho_maximo, altura_zona * 0.80)
    larg1 = stringWidth(nome, fonte, s1)
    if larg1 > largura_max:
        s1 = s1 * largura_max / larg1
    s1 = max(8.0, s1)

    # duas linhas
    linhas = None
    s2 = 0.0
    if len(nome.split()) > 1:
        s2 = min(tamanho_maximo, altura_zona / (2 * entrelinha) * 0.98)
        while s2 >= 8:
            tentativa = quebrar_texto_duas_linhas(c, nome, fonte, s2, largura_max)
            if all(stringWidth(l, fonte, s2) <= largura_max for l in tentativa):
                linhas = tentativa
                break
            s2 -= 0.5

    preto = colors.HexColor("#111111")
    if linhas is None or len(linhas) < 2 or s2 < s1 * 1.12:
        _mao_texto(c, nome, centro_x, centro_y - s1 * 0.36, fonte, s1,
                   preto, preto, s1 * 0.028, inclinacao=8)
        return

    espaco = s2 * entrelinha
    for indice, linha in enumerate(linhas[:2]):
        deslocamento = espaco / 2 if indice == 0 else -espaco / 2
        _mao_texto(c, linha, centro_x, centro_y + deslocamento - s2 * 0.36, fonte, s2,
                   preto, preto, s2 * 0.028, inclinacao=8)


def _mao_preco(c, produto, x, y, largura, altura, escala):
    """Preço grande: inteiro + centavos menores e elevados + barra embaixo.
    Se houver preço anterior, mostra 'DE R$ x' pequeno acima do preço."""
    preco_de = str(
        produto.get("preco_de") or produto.get("precoDe") or
        produto.get("preco_anterior") or produto.get("precoAnterior") or
        produto.get("de") or ""
    ).strip()
    preco_por = str(
        produto.get("preco_por") or produto.get("precoPor") or
        produto.get("preco_atual") or produto.get("precoAtual") or
        produto.get("por") or produto.get("preco") or ""
    ).strip()

    partes = separar_preco(preco_por)
    if not partes:
        return
    inteiro, centavos = partes

    fonte = "Helvetica-Bold"
    ALTURA_DIGITO = 0.718
    K_CENT = 0.56          # centavos em relação ao inteiro
    sobra = 0.13           # espaço da borda grossa dos números (em "s")

    caixa_x = x + largura * 0.04
    caixa_w = largura * 0.92
    caixa_y = y + altura * 0.045
    caixa_h = altura * 0.445

    # preço anterior (opcional), pequeno, acima do preço
    if preco_de:
        tam_de = max(9, min(altura * 0.033, 30 * escala))
        antigo = formatar_preco(preco_de)
        texto_de = f"DE {antigo}"   # formatar_preco já inclui o "R$"
        while tam_de > 7 and stringWidth(texto_de, fonte, tam_de) > caixa_w * 0.6:
            tam_de -= 0.5
        y_de = caixa_y + caixa_h - tam_de * 0.75
        largura_de = stringWidth(texto_de, fonte, tam_de)
        _mao_texto(c, texto_de, x + largura / 2.0, y_de, fonte, tam_de,
                   colors.HexColor("#8a0009"), colors.HexColor("#8a0009"), tam_de * 0.02)
        c.saveState()
        c.setStrokeColor(colors.HexColor("#8a0009"))
        c.setLineWidth(max(1.0, tam_de * 0.10))
        c.line(x + largura / 2.0 - largura_de * 0.12, y_de + tam_de * 0.30,
               x + largura / 2.0 + largura_de / 2.0, y_de + tam_de * 0.30)
        c.restoreState()
        caixa_h -= tam_de * 1.5

    def larguras(s):
        w_int = stringWidth(inteiro, fonte, s)
        w_cent = stringWidth(centavos, fonte, s * K_CENT)
        gap = s * 0.035
        return w_int, w_cent, gap, w_int + gap + w_cent + sobra * s

    # tudo cresce linearmente com s: dá para calcular direto
    s_largura = caixa_w / larguras(1.0)[3]
    s_altura = caixa_h / (ALTURA_DIGITO + sobra)
    s = max(10, min(s_largura, s_altura))

    w_int, w_cent, gap, total = larguras(s)
    x0 = x + largura / 2.0 - total / 2.0 + sobra * s / 2.0
    altura_digito = ALTURA_DIGITO * s
    y_base = caixa_y + (caixa_h - altura_digito) / 2.0

    # inteiro
    _mao_texto_bolha(c, inteiro, x0 + w_int / 2.0, y_base, s)

    # centavos: elevados (alinhados ao topo do inteiro)
    s_cent = s * K_CENT
    y_cent = y_base + altura_digito - ALTURA_DIGITO * s_cent - s * 0.02
    x_cent = x0 + w_int + gap
    _mao_texto_bolha(c, centavos, x_cent + w_cent / 2.0, y_cent, s_cent)

    # barra (traço) embaixo dos centavos
    _mao_barra_bolha(c, x_cent + w_cent * 0.02, x_cent + w_cent * 0.98,
                     y_base + s * 0.03, s * 0.085)


def desenhar_layout_mao(
    c, produto, x, y, largura, altura, edicao=None
):
    nome = produto.get("nome", "").strip()
    chamada = obter_chamada(produto)
    observacao = produto.get("observacao", "").strip()
    unidade = obter_unidade(produto)
    centro_x = x + largura / 2
    escala = fator_escala(largura, altura)
    preto = colors.HexColor("#111111")

    c.saveState()

    # tudo é recortado dentro da placa (não invade a placa vizinha na folha)
    limite = c.beginPath()
    limite.rect(x, y, largura, altura)
    c.clipPath(limite, stroke=0, fill=0)

    # fundo amarelo
    c.setFillColor(colors.HexColor("#ffe000"))
    c.rect(x, y, largura, altura, fill=1, stroke=0)

    # explosão amarela + raios laranja atrás do preço
    _mao_fundo_explosao(c, x, y, largura, altura, escala)

    # chamada na moldura
    _mao_moldura_chamada(
        c, chamada, centro_x,
        y + altura * 0.842, altura * 0.122,
        largura * 0.86, escala
    )

    # nome
    _mao_nome(
        c, nome, centro_x, y + altura * 0.718,
        largura * 0.92, altura * 0.20,
        max(18, largura * 0.20)
    )

    # linha com a unidade no meio
    y_linha = y + altura * 0.592
    tam_un = max(9, min(altura * 0.046, 34 * escala))
    larg_un = stringWidth(unidade, "Helvetica-Bold", tam_un)
    folga = tam_un * 0.55
    c.saveState()
    c.setStrokeColor(preto)
    c.setLineCap(1)
    c.setLineWidth(max(1.4, 3.0 * escala))
    c.line(x + largura * 0.08, y_linha + tam_un * 0.05,
           centro_x - larg_un / 2.0 - folga, y_linha + tam_un * 0.18)
    c.line(centro_x + larg_un / 2.0 + folga, y_linha + tam_un * 0.18,
           x + largura * 0.92, y_linha - tam_un * 0.05)
    c.restoreState()
    _mao_texto(c, unidade, centro_x, y_linha - tam_un * 0.12, "Helvetica-Bold",
               tam_un, preto, preto, tam_un * 0.03, inclinacao=8)

    # observação (opcional), pequena, logo abaixo da linha
    if observacao:
        tam_obs = max(8, min(largura * 0.032, 22 * escala))
        while tam_obs > 7 and stringWidth(observacao, "Helvetica-Bold", tam_obs) > largura * 0.80:
            tam_obs -= 0.5
        _mao_texto(c, observacao, centro_x, y + altura * 0.548, "Helvetica-Bold",
                   tam_obs, preto, preto, tam_obs * 0.02, inclinacao=8)

    # preço
    _mao_preco(c, produto, x, y, largura, altura, escala)

    c.restoreState()


# ============================================================
# SELEÇÃO DO LAYOUT
# ============================================================

# Os layouts anteriores continuam iguais; "padrao" e "mao" (Modelo à mão) foram adicionados.
LAYOUTS_DISPONIVEIS = {
    "mao": desenhar_layout_mao,
    "padrao": desenhar_layout_padrao,
    "foto": desenhar_layout_foto,
    "amarelo_total": desenhar_layout_amarelo_total,
    "vermelho": desenhar_layout_vermelho,
    "azul": desenhar_layout_azul,
    "preto": desenhar_layout_preto,
    "classico": desenhar_layout_classico,
    "oferta": desenhar_layout_oferta,
    "moderno": desenhar_layout_moderno,
    "premium": desenhar_layout_premium,
    "impacto": desenhar_layout_impacto,
}

# Quantas placas cabem em cada tamanho (usado também pelo módulo de solicitações).
CAPACIDADE_TAMANHO = {
    "P": 9,    # 9 por A4 em pé
    "M": 2,    # 2 por A4 em pé
    "G": 1,    # 1 por A4 em pé
    "GG": 1,   # 2 A4 horizontais
    "XG": 1,   # 4 A4
    "GH": 1,   # 1 por A4 deitado (paisagem)
    "MH": 4,   # 4 por A4 deitado (paisagem)
}


def desenhar_placa(
    c, x, y, largura, altura, produto,
    layout="foto", edicao=None
):
    desenhador = LAYOUTS_DISPONIVEIS.get(layout, desenhar_layout_foto)
    desenhador(c, produto, x, y, largura, altura, edicao)


# ============================================================
# LINHAS DE CORTE
# ============================================================

# ============================================================

# ============================================================
# LINHAS DE CORTE
# ============================================================

def linha_tracejada(c, x1, y1, x2, y2):
    c.saveState()

    c.setDash(4, 3)
    c.setStrokeColorRGB(
        0.55,
        0.55,
        0.55
    )

    c.setLineWidth(0.6)

    c.line(
        x1, y1,
        x2, y2
    )

    c.restoreState()


# ============================================================
# MARCA DE ALINHAMENTO
# ============================================================

def marca_alinhamento(c, x, y):
    tam = 5 * mm

    c.saveState()

    c.setStrokeColor(colors.black)
    c.setLineWidth(0.6)

    c.line(
        x - tam, y,
        x + tam, y
    )

    c.line(
        x, y - tam,
        x, y + tam
    )

    c.restoreState()


# ============================================================
# COMPATIBILIDADE / LOG DA EDIÇÃO
# ============================================================

def aplicar_edicao_visual(
    c,
    edicao,
    x,
    y,
    largura,
    altura
):
    """
    As edições agora são aplicadas diretamente por cada elemento
    durante o desenho da placa.

    Esta função fica apenas para compatibilidade e diagnóstico.
    Ela NÃO desenha os elementos novamente, evitando duplicação.
    """
    if not edicao:
        return

    elementos = edicao.get("elementos", {})

    if not elementos:
        return

    print("EDIÇÃO VISUAL RECEBIDA:")
    print(edicao)

    for nome, item in elementos.items():
        if not item.get("visivel", True):
            continue

        x_percent = float(
            item.get("xPercent", 0) or 0
        )

        y_percent = float(
            item.get("yPercent", 0) or 0
        )

        pos_x = (
            x
            + x_percent / 100 * largura
        )

        pos_y = (
            y
            + altura
            - y_percent / 100 * altura
        )

        print(
            f"Elemento: {nome} | "
            f"X: {pos_x:.2f} | "
            f"Y: {pos_y:.2f} | "
            f"Fonte: {item.get('fontSize')}"
        )


# ============================================================
# GERAÇÃO DO PDF
# ============================================================

def criar_pdf(dados):
    produtos = dados.get("produtos", [])
    tamanho = dados.get("tamanho", "G")
    layout = dados.get("layout", "foto")
    edicao = dados.get("edicao")

    buffer = io.BytesIO()

    c = canvas.Canvas(
        buffer,
        pagesize=A4
    )

    largura_pagina, altura_pagina = A4

    # ========================================================
    # P — 9 PLACAS POR A4
    # ========================================================

    if tamanho == "P":
        cols = 3
        rows = 3

        cel_largura = largura_pagina / cols
        cel_altura = altura_pagina / rows

        posicoes = [
            (
                col * cel_largura,
                row * cel_altura
            )
            for row in range(rows)
            for col in range(cols)
        ]

        for i, produto in enumerate(produtos[:9]):
            x, y = posicoes[i]

            # Cada placa do P recebe sua própria edição visual.
            if isinstance(edicao, dict) and isinstance(edicao.get("placas"), list):
                edicao_produto = edicao["placas"][i] if i < len(edicao["placas"]) else None
            else:
                edicao_produto = edicao if i == 0 else None

            desenhar_placa(
                c,
                x, y,
                cel_largura,
                cel_altura,
                produto,
                layout,
                edicao_produto
            )

        for col in range(1, cols):
            linha_tracejada(
                c,
                col * cel_largura,
                0,
                col * cel_largura,
                altura_pagina
            )

        for row in range(1, rows):
            linha_tracejada(
                c,
                0,
                row * cel_altura,
                largura_pagina,
                row * cel_altura
            )

        c.showPage()

    # ========================================================
    # M — 2 PLACAS POR A4
    # ========================================================

    elif tamanho == "M":
        cel_largura = largura_pagina
        cel_altura = altura_pagina / 2

        posicoes = [
            (0, cel_altura),
            (0, 0)
        ]

        for i, produto in enumerate(produtos[:2]):
            x, y = posicoes[i]

            # Cada placa do M recebe sua própria edição visual.
            if isinstance(edicao, dict) and isinstance(edicao.get("placas"), list):
                edicao_produto = edicao["placas"][i] if i < len(edicao["placas"]) else None
            else:
                edicao_produto = edicao if i == 0 else None

            desenhar_placa(
                c,
                x, y,
                cel_largura,
                cel_altura,
                produto,
                layout,
                edicao_produto
            )

        if len(produtos) == 2:
            linha_tracejada(
                c,
                0,
                cel_altura,
                largura_pagina,
                cel_altura
            )

        c.showPage()

    # ========================================================
    # G — 1 PLACA POR A4
    # ========================================================

    elif tamanho == "G":
        if produtos:
            desenhar_placa(
                c,
                0, 0,
                largura_pagina,
                altura_pagina,
                produtos[0],
                layout,
                edicao
            )

        c.showPage()

    # ========================================================
    # GH — G HORIZONTAL: 1 PLACA NA FOLHA A4 DEITADA (PAISAGEM)
    # ========================================================

    elif tamanho == "GH":
        largura_h, altura_h = landscape(A4)
        c.setPageSize((largura_h, altura_h))

        if produtos:
            desenhar_placa(
                c,
                0, 0,
                largura_h,
                altura_h,
                produtos[0],
                layout,
                edicao
            )

        c.showPage()

    # ========================================================
    # MH — M HORIZONTAL: 4 PLACAS NA FOLHA A4 DEITADA (2 x 2)
    # ========================================================

    elif tamanho == "MH":
        largura_h, altura_h = landscape(A4)
        c.setPageSize((largura_h, altura_h))

        cel_largura = largura_h / 2
        cel_altura = altura_h / 2

        # ordem: topo-esquerda, topo-direita, baixo-esquerda, baixo-direita
        posicoes = [
            (0, cel_altura),
            (cel_largura, cel_altura),
            (0, 0),
            (cel_largura, 0),
        ]

        for i, produto in enumerate(produtos[:4]):
            x, y = posicoes[i]

            if isinstance(edicao, dict) and isinstance(edicao.get("placas"), list):
                edicao_produto = edicao["placas"][i] if i < len(edicao["placas"]) else None
            else:
                edicao_produto = edicao if i == 0 else None

            desenhar_placa(
                c,
                x, y,
                cel_largura,
                cel_altura,
                produto,
                layout,
                edicao_produto
            )

        # linhas de corte em cruz
        linha_tracejada(c, cel_largura, 0, cel_largura, altura_h)
        linha_tracejada(c, 0, cel_altura, largura_h, cel_altura)

        c.showPage()

    # ========================================================
    # GG — 2 A4 HORIZONTAIS / LADO A LADO
    # ========================================================

    elif tamanho == "GG":
        produto = produtos[0] if produtos else {}

        largura_a4 = altura_pagina
        altura_a4 = largura_pagina

        largura_total = largura_a4
        altura_total = altura_a4 * 2

        c.setPageSize(
            (
                largura_a4,
                altura_a4
            )
        )

        def desenhar_arte_gg():
            c.setFillColor(colors.white)

            c.rect(
                0, 0,
                largura_total,
                altura_total,
                fill=1,
                stroke=0
            )

            desenhar_placa(
                c,
                0, 0,
                largura_total,
                altura_total,
                produto,
                layout,
                edicao
            )

            # Guias tracejadas de montagem, posicionadas junto à emenda
            # entre as duas folhas A4. As linhas ajudam a alinhar o corte.
            c.saveState()
            c.setDash(4, 3)
            c.setStrokeColor(colors.HexColor("#777777"))
            c.setLineWidth(0.65)
            margem_guia = 5 * mm
            c.line(0, altura_a4, largura_total, altura_a4)
            c.line(0, altura_a4 - margem_guia, largura_total, altura_a4 - margem_guia)
            c.line(0, altura_a4 + margem_guia, largura_total, altura_a4 + margem_guia)
            c.restoreState()

        c.saveState()
        c.translate(0, -altura_a4)
        desenhar_arte_gg()
        c.restoreState()
        c.showPage()

        c.saveState()
        desenhar_arte_gg()
        c.restoreState()
        c.showPage()

    # ========================================================
    # XG — 4 A4
    # ========================================================

    elif tamanho == "XG":
        produto = produtos[0] if produtos else {}

        largura_a4 = largura_pagina
        altura_a4 = altura_pagina

        largura_total = largura_a4 * 2
        altura_total = altura_a4 * 2

        c.setPageSize(A4)

        def desenhar_arte_xg():
            c.setFillColor(colors.white)

            c.rect(
                0, 0,
                largura_total,
                altura_total,
                fill=1,
                stroke=0
            )

            desenhar_placa(
                c,
                0, 0,
                largura_total,
                altura_total,
                produto,
                layout,
                edicao
            )

            # Guias tracejadas para facilitar a união das quatro folhas A4.
            c.saveState()
            c.setDash(4, 3)
            c.setStrokeColor(colors.HexColor("#777777"))
            c.setLineWidth(0.65)
            margem_guia = 5 * mm
            c.line(largura_a4, 0, largura_a4, altura_total)
            c.line(largura_a4 - margem_guia, 0, largura_a4 - margem_guia, altura_total)
            c.line(largura_a4 + margem_guia, 0, largura_a4 + margem_guia, altura_total)
            c.line(0, altura_a4, largura_total, altura_a4)
            c.line(0, altura_a4 - margem_guia, largura_total, altura_a4 - margem_guia)
            c.line(0, altura_a4 + margem_guia, largura_total, altura_a4 + margem_guia)
            c.restoreState()

        c.saveState()
        c.translate(0, -altura_a4)
        desenhar_arte_xg()
        c.restoreState()
        c.showPage()

        c.saveState()
        c.translate(-largura_a4, -altura_a4)
        desenhar_arte_xg()
        c.restoreState()
        c.showPage()

        c.saveState()
        desenhar_arte_xg()
        c.restoreState()
        c.showPage()

        c.saveState()
        c.translate(-largura_a4, 0)
        desenhar_arte_xg()
        c.restoreState()
        c.showPage()

    # ========================================================
    # FALLBACK
    # ========================================================

    else:
        if produtos:
            desenhar_placa(
                c,
                0, 0,
                largura_pagina,
                altura_pagina,
                produtos[0],
                layout,
                edicao
            )

        c.showPage()

    c.save()

    buffer.seek(0)

    return buffer.getvalue()


# ============================================================
# ROTA — GERAR PDF FINAL
# ============================================================

@app.route("/gerar-pdf", methods=["POST"])
def gerar_pdf():
    dados = request.get_json() or {}

    try:
        pdf_bytes = criar_pdf(dados)

        return send_file(
            io.BytesIO(pdf_bytes),
            mimetype="application/pdf",
            as_attachment=False,
            download_name="placas_final.pdf"
        )

    except Exception as erro:
        print(
            "ERRO AO GERAR PDF:",
            erro
        )

        return jsonify({
            "erro": "Não foi possível gerar o PDF."
        }), 500


# ============================================================
# ROTA — IMPRIMIR
# ============================================================

@app.route("/imprimir-pdf", methods=["POST"])
def imprimir_pdf():
    """
    Retorna o mesmo PDF em modo inline, preparado para ser
    aberto pelo navegador e enviado para a impressão.
    """
    dados = request.get_json() or {}

    try:
        pdf_bytes = criar_pdf(dados)

        resposta = send_file(
            io.BytesIO(pdf_bytes),
            mimetype="application/pdf",
            as_attachment=False,
            download_name="placas_para_impressao.pdf"
        )

        return resposta

    except Exception as erro:
        print(
            "ERRO AO PREPARAR IMPRESSÃO:",
            erro
        )

        return jsonify({
            "erro": "Não foi possível preparar a impressão."
        }), 500


# ============================================================
# ROTA — GERAR PRÉVIA
# ============================================================

@app.route("/gerar-preview", methods=["POST"])
def gerar_preview():
    """
    Gera a prévia ao vivo. Para GG/XG junta as páginas em uma única
    imagem para que o usuário visualize a placa completa, sem duplicar
    os textos do PDF com camadas HTML sobrepostas.
    """
    dados = request.get_json() or {}

    try:
        pdf_bytes = criar_pdf(dados)
        documento = pymupdf.open(stream=pdf_bytes, filetype="pdf")
        if documento.page_count == 0:
            documento.close()
            return jsonify({"erro": "O PDF não possui páginas."}), 500

        escala = 1.5
        paginas = []
        indices = list(range(documento.page_count))
        tamanho = dados.get("tamanho", "G")

        # A ordem das páginas do PDF é: GG = topo/baixo; XG = topo-esquerda,
        # topo-direita, baixo-esquerda, baixo-direita.
        if tamanho == "GG":
            indices = indices[:2]
        elif tamanho == "XG":
            indices = indices[:4]
        else:
            indices = indices[:1]

        for indice in indices:
            pix = documento[indice].get_pixmap(
                matrix=pymupdf.Matrix(escala, escala),
                alpha=False
            )
            paginas.append(Image.open(io.BytesIO(pix.tobytes("png"))).convert("RGB"))

        documento.close()

        if tamanho == "GG" and len(paginas) >= 2:
            largura = max(img.width for img in paginas)
            paginas = [img.resize((largura, int(img.height * largura / img.width))) for img in paginas]
            imagem_final = Image.new("RGB", (largura, sum(img.height for img in paginas)), "white")
            y = 0
            for img in paginas:
                imagem_final.paste(img, (0, y))
                y += img.height
        elif tamanho == "XG" and len(paginas) >= 4:
            largura = max(img.width for img in paginas)
            altura = max(img.height for img in paginas)
            paginas = [img.resize((largura, altura)) for img in paginas]
            imagem_final = Image.new("RGB", (largura * 2, altura * 2), "white")
            imagem_final.paste(paginas[0], (0, 0))
            imagem_final.paste(paginas[1], (largura, 0))
            imagem_final.paste(paginas[2], (0, altura))
            imagem_final.paste(paginas[3], (largura, altura))
        else:
            imagem_final = paginas[0]

        imagem = io.BytesIO()
        imagem_final.save(imagem, format="PNG", optimize=True)
        imagem.seek(0)
        return send_file(imagem, mimetype="image/png")

    except Exception as erro:
        print("ERRO AO GERAR PRÉVIA:", erro)
        return jsonify({"erro": "Não foi possível gerar a prévia."}), 500


@app.route("/gerar-previews", methods=["POST"])
def gerar_previews():
    """Retorna uma imagem para cada página real do PDF, para a tela de revisão."""
    dados = request.get_json() or {}

    try:
        pdf_bytes = criar_pdf(dados)
        documento = pymupdf.open(stream=pdf_bytes, filetype="pdf")
        if documento.page_count == 0:
            documento.close()
            return jsonify({"erro": "O PDF não possui páginas."}), 500

        paginas = []
        for indice, pagina in enumerate(documento):
            pix = pagina.get_pixmap(matrix=pymupdf.Matrix(1.25, 1.25), alpha=False)
            paginas.append({
                "numero": indice + 1,
                "imagem": base64.b64encode(pix.tobytes("png")).decode("ascii"),
                "largura": pagina.rect.width,
                "altura": pagina.rect.height
            })

        documento.close()
        return jsonify({"paginas": paginas, "tamanho": dados.get("tamanho", "G")})

    except Exception as erro:
        print("ERRO AO GERAR PRÉVIAS DE REVISÃO:", erro)
        return jsonify({"erro": "Não foi possível gerar as prévias das páginas."}), 500


# ============================================================
# MÓDULO GERAR POR CÓDIGO — BUSCA DO PRODUTO NO ERP
# Cada empresa tem a sua conexão de ERP, guardada na tabela
# "erp_conexoes" do Supabase (veja sql/erp_conexoes.sql e erp.py).
# ============================================================

TABELA_ERP = "erp_conexoes"
ID_ERP_PADRAO = "padrao"   # conexão vinda do .env (ERP_MODO)


def _linha_para_conexao(linha):
    return {
        "tipo": linha.get("tipo"),
        "config": linha.get("config") or {},
        "segredos": linha.get("segredos") or {},
    }


def _carregar_conexao(id_empresa):
    """Devolve a conexão da empresa escolhida. Levanta ERPNaoConfigurado
    se não existir. id "padrao" = a que vem do .env."""
    id_empresa = str(id_empresa or "").strip()

    if id_empresa == ID_ERP_PADRAO:
        conexao = erp.conexao_do_ambiente()
        if conexao is None:
            raise erp.ERPNaoConfigurado("O ERP padrão (.env) não está configurado.")
        return conexao

    if not _UUID.match(id_empresa):
        raise erp.ERPNaoConfigurado("Empresa/ERP inválido.")
    if supabase is None:
        raise erp.ERPNaoConfigurado("Supabase não configurado neste sistema.")

    try:
        resposta = (
            supabase.table(TABELA_ERP).select("*")
            .eq("id", id_empresa).eq("ativo", True).limit(1).execute()
        )
    except Exception as erro:
        print("ERRO AO LER CONEXÃO DE ERP:", erro)
        raise erp.ERPNaoConfigurado(
            "Não foi possível ler as conexões de ERP. A tabela erp_conexoes foi criada?"
        )

    if not resposta.data:
        raise erp.ERPNaoConfigurado("Esse ERP não foi encontrado ou está desativado.")
    return _linha_para_conexao(resposta.data[0])


def _conexao_automatica():
    """Quando a tela não escolhe empresa: usa a única existente, se houver."""
    candidatas = []
    padrao = erp.conexao_do_ambiente()
    if padrao:
        candidatas.append(padrao)

    if supabase is not None:
        try:
            resposta = (
                supabase.table(TABELA_ERP).select("*")
                .eq("ativo", True).limit(2).execute()
            )
            candidatas += [_linha_para_conexao(l) for l in (resposta.data or [])]
        except Exception as erro:
            print("ERRO AO LISTAR CONEXÕES DE ERP:", erro)

    if len(candidatas) == 1:
        return candidatas[0]
    if len(candidatas) > 1:
        raise erp.ERPNaoConfigurado("Escolha a empresa do ERP.")
    return None


@app.route("/api/erp-empresas")
def api_erp_empresas():
    """Lista (sem segredos) as empresas que têm ERP cadastrado."""
    empresas = []

    if erp.conexao_do_ambiente():
        empresas.append({
            "id": ID_ERP_PADRAO,
            "empresa": os.environ.get("ERP_NOME", "").strip() or "ERP padrão (.env)",
        })

    if supabase is not None:
        try:
            resposta = supabase.table(TABELA_ERP).select("*").eq("ativo", True).execute()
            linhas = sorted(resposta.data or [], key=lambda l: str(l.get("empresa", "")).lower())
            empresas += [{"id": l["id"], "empresa": l.get("empresa", "")} for l in linhas]
        except Exception as erro:
            print("ERRO AO LISTAR EMPRESAS DE ERP:", erro)

    return jsonify({"empresas": empresas})


@app.route("/api/central-status")
def api_central_status():
    """Diz à tela se a integração com a Central (login do cliente) está ativa neste servidor."""
    return jsonify({
        "central": central_auth.configurada(),
        "legado": central_auth.permitir_legado(),
    })


def _produto_pela_central(codigo, token):
    """Integração nativa: a Central identifica o cliente e escolhe a fonte (ERP ou catálogo)."""
    try:
        return jsonify(central_auth.buscar_produto(codigo, token))
    except ValueError as erro:
        return jsonify({"erro": str(erro)}), 400
    except central_auth.CentralAcessoNegado as erro:
        # 401/403: a tela avisa que a sessão expirou e libera o preenchimento manual
        return jsonify({"erro": str(erro), "manual": True, "sessao": True}), erro.status
    except erp.ProdutoNaoEncontrado as erro:
        return jsonify({"erro": str(erro), "manual": True}), 404
    except (central_auth.CentralErro, central_auth.CentralNaoConfigurada) as erro:
        print("ERRO NA CENTRAL:", erro)
        return jsonify({"erro": str(erro), "manual": True}), 502


@app.route("/api/produto/<codigo>")
def api_produto_por_codigo(codigo):
    """Busca nome, unidade e preço do produto.

    1) Com login da Central (cabeçalho Authorization) e a integração configurada no servidor:
       usa a Central (ERP nativo ou catálogo da Central, conforme o cliente).
    2) Sem login: usa a conexão de ERP antiga (tela "Conexões de ERP"), a menos que
       PERMITIR_ERP_LEGADO=0.
    """
    token = central_auth.token_do_pedido(request)
    if token and central_auth.configurada():
        return _produto_pela_central(codigo, token)

    if token and not central_auth.configurada():
        print("AVISO: login da Central recebido, mas CENTRAL_SUPABASE_URL/ANON_KEY não estão no .env; usando o ERP antigo.")

    if not token and not central_auth.permitir_legado():
        return jsonify({
            "erro": "Abra o Cartazeamento pela Central para consultar produtos.",
            "manual": True,
        }), 401

    empresa = request.args.get("empresa", "").strip()

    try:
        conexao = _carregar_conexao(empresa) if empresa else _conexao_automatica()
        produto = erp.buscar_produto(codigo, conexao)
        return jsonify(produto)

    except ValueError as erro:
        return jsonify({"erro": str(erro)}), 400

    except erp.ERPNaoConfigurado as erro:
        # manual=True avisa a tela para liberar o preenchimento manual.
        return jsonify({"erro": str(erro), "manual": True}), 503

    except erp.ProdutoNaoEncontrado as erro:
        return jsonify({"erro": str(erro), "manual": True}), 404

    except erp.ERPErro as erro:
        print("ERRO NO ERP:", erro)
        return jsonify({"erro": str(erro), "manual": True}), 502


# ------------------------------------------------------------
# Administração das conexões (protegida por ADMIN_TOKEN do .env)
# ------------------------------------------------------------

def _exigir_admin():
    """Devolve uma resposta de erro se a senha de administrador não bater;
    devolve None se estiver tudo certo."""
    esperado = os.environ.get("ADMIN_TOKEN", "").strip()

    if not esperado:
        return jsonify({
            "erro": "Defina ADMIN_TOKEN no arquivo .env para usar a tela Conexões de ERP."
        }), 503

    enviado = request.headers.get("X-Admin-Token", "")
    if not hmac.compare_digest(enviado.encode("utf-8"), esperado.encode("utf-8")):
        time.sleep(0.6)  # atrapalha tentativas de adivinhar a senha
        return jsonify({"erro": "Senha de administrador incorreta."}), 401

    return None


def _conexao_para_tela(linha):
    """Versão da conexão que pode ir para o navegador: SEM chave/token."""
    segredos = linha.get("segredos") or {}
    return {
        "id": linha.get("id"),
        "empresa": linha.get("empresa", ""),
        "tipo": linha.get("tipo", ""),
        "ativo": bool(linha.get("ativo", True)),
        "config": linha.get("config") or {},
        "tem_chave": bool(segredos.get("chave")),
        "tem_token": bool(segredos.get("token")),
    }


def _ler_linha_erp(id_conexao):
    if supabase is None:
        return None
    try:
        resposta = supabase.table(TABELA_ERP).select("*").eq("id", id_conexao).limit(1).execute()
        return resposta.data[0] if resposta.data else None
    except Exception as erro_banco:
        print("ERRO AO LER CONEXÃO:", erro_banco)
        return None


@app.route("/api/erp-admin/entrar", methods=["POST"])
def erp_admin_entrar():
    erro = _exigir_admin()
    if erro:
        return erro
    return jsonify({"ok": True})


@app.route("/api/erp-conexoes", methods=["GET"])
def erp_conexoes_listar():
    erro = _exigir_admin()
    if erro:
        return erro
    if supabase is None:
        return _supabase_indisponivel()

    try:
        resposta = supabase.table(TABELA_ERP).select("*").execute()
        linhas = sorted(resposta.data or [], key=lambda l: str(l.get("empresa", "")).lower())
        return jsonify({"conexoes": [_conexao_para_tela(l) for l in linhas]})
    except Exception as erro_banco:
        print("ERRO AO LISTAR CONEXÕES:", erro_banco)
        return jsonify({
            "erro": "Não foi possível ler as conexões. Você rodou o sql/erp_conexoes.sql no Supabase?"
        }), 500


def _montar_conexao_do_corpo(dados):
    """Monta (conexao, id_existente) a partir do que a tela enviou.
    Campo de segredo em branco = mantém o que já estava salvo."""
    tipo = str(dados.get("tipo") or "").strip().lower()
    config = erp.validar_config(tipo, dados.get("config"))

    id_existente = str(dados.get("id") or "").strip()
    segredos_antigos = {}
    if id_existente:
        if not _UUID.match(id_existente):
            raise ValueError("Identificador inválido.")
        linha = _ler_linha_erp(id_existente)
        if linha:
            segredos_antigos = linha.get("segredos") or {}

    enviados = dados.get("segredos") or {}
    chave = "chave" if tipo == "supabase" else "token"
    novo = str(enviados.get(chave) or "").strip()[:500]
    segredos = {chave: novo or segredos_antigos.get(chave, "")}
    # se o usuário limpou a URL do Supabase, a chave própria deixa de valer
    if tipo == "supabase" and not config.get("url"):
        segredos = {}

    return {"tipo": tipo, "config": config, "segredos": segredos}, id_existente


@app.route("/api/erp-conexoes", methods=["POST"])
def erp_conexoes_salvar():
    erro = _exigir_admin()
    if erro:
        return erro
    if supabase is None:
        return _supabase_indisponivel()

    dados = request.get_json(silent=True) or {}
    empresa = _texto(dados.get("empresa"), 60)
    if not empresa:
        return jsonify({"erro": "Informe o nome da empresa."}), 400

    try:
        conexao, id_existente = _montar_conexao_do_corpo(dados)
    except ValueError as erro_validacao:
        return jsonify({"erro": str(erro_validacao)}), 400

    registro = {
        "empresa": empresa,
        "tipo": conexao["tipo"],
        "ativo": bool(dados.get("ativo", True)),
        "config": conexao["config"],
        "segredos": conexao["segredos"],
    }

    try:
        if id_existente:
            supabase.table(TABELA_ERP).update(registro).eq("id", id_existente).execute()
            novo_id = id_existente
        else:
            resultado = supabase.table(TABELA_ERP).insert(registro).execute()
            novo_id = resultado.data[0].get("id") if resultado.data else None
        return jsonify({"ok": True, "id": novo_id})
    except Exception as erro_banco:
        print("ERRO AO SALVAR CONEXÃO:", erro_banco)
        return jsonify({"erro": "Não foi possível salvar. A tabela erp_conexoes existe?"}), 500


@app.route("/api/erp-conexoes/<id_conexao>", methods=["DELETE"])
def erp_conexoes_excluir(id_conexao):
    erro = _exigir_admin()
    if erro:
        return erro
    if supabase is None:
        return _supabase_indisponivel()
    if not _UUID.match(id_conexao):
        return jsonify({"erro": "Identificador inválido."}), 400

    try:
        supabase.table(TABELA_ERP).delete().eq("id", id_conexao).execute()
        return jsonify({"ok": True})
    except Exception as erro_banco:
        print("ERRO AO EXCLUIR CONEXÃO:", erro_banco)
        return jsonify({"erro": "Não foi possível excluir."}), 500


@app.route("/api/erp-conexoes/testar", methods=["POST"])
def erp_conexoes_testar():
    """Testa uma conexão ANTES de salvar, com um código real de produto."""
    erro = _exigir_admin()
    if erro:
        return erro

    dados = request.get_json(silent=True) or {}

    try:
        conexao, _ = _montar_conexao_do_corpo(dados)
        produto = erp.buscar_produto(dados.get("codigo"), conexao)
        return jsonify({"ok": True, "produto": produto})
    except (ValueError, erp.ERPNaoConfigurado, erp.ProdutoNaoEncontrado, erp.ERPErro) as erro_teste:
        return jsonify({"ok": False, "erro": str(erro_teste)})


@app.route("/api/erp-conexoes/estrutura", methods=["POST"])
def erp_conexoes_estrutura():
    """Lista tabelas/colunas do Supabase do ERP para a tela sugerir os nomes."""
    erro = _exigir_admin()
    if erro:
        return erro

    dados = request.get_json(silent=True) or {}
    url = str(dados.get("url") or "").strip().rstrip("/")
    chave = str(dados.get("chave") or "").strip()

    # Editando uma conexão já salva: se a chave veio em branco, usa a guardada.
    id_existente = str(dados.get("id") or "").strip()
    if id_existente and not chave and _UUID.match(id_existente) and supabase is not None:
        try:
            linha = _ler_linha_erp(id_existente)
            if linha:
                chave = (linha.get("segredos") or {}).get("chave", "")
        except Exception:
            pass

    try:
        if url and not chave:
            raise ValueError("Informe a chave do Supabase desse ERP.")
        if url:
            erp.validar_url_externa(url)
        return jsonify({"ok": True, **erp.descobrir_estrutura(url, chave, dados.get("tabela"))})
    except (ValueError, erp.ERPNaoConfigurado, erp.ERPErro) as erro_estrutura:
        return jsonify({"ok": False, "erro": str(erro_estrutura)})


# ============================================================
# MÓDULO SOLICITAÇÃO DA LOJA
# As solicitações ficam na tabela "solicitacoes_placas" do Supabase
# (veja sql/solicitacoes_placas.sql). Assim vários celulares enviam
# e a central enxerga tudo no mesmo lugar.
# ============================================================

TABELA_SOLICITACOES = "solicitacoes_placas"
STATUS_SOLICITACAO = ("pendente", "impresso", "cancelado")
_UUID = re.compile(r"^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$")


def _texto(valor, limite):
    return str(valor or "").strip()[:limite]


def _sanitizar_item(item):
    tamanho = _texto(item.get("tamanho"), 4).upper()
    if tamanho not in CAPACIDADE_TAMANHO:
        tamanho = "P"

    return {
        "codigo": _texto(item.get("codigo"), 30),
        "nome": _texto(item.get("nome"), 80),
        "observacao": _texto(item.get("observacao"), 80),
        "chamada": _texto(item.get("chamada"), 30) or "OFERTA",
        "unidade": _texto(item.get("unidade"), 10) or "UN",
        "de": _texto(item.get("de"), 15),
        "por": _texto(item.get("por"), 15),
        "tamanho": tamanho,
    }


def _supabase_indisponivel():
    return jsonify({
        "erro": "Supabase não configurado. Confira SUPABASE_URL e SUPABASE_KEY no arquivo .env."
    }), 503


@app.route("/api/solicitacoes", methods=["POST"])
def criar_solicitacao():
    if supabase is None:
        return _supabase_indisponivel()

    dados = request.get_json(silent=True) or {}

    loja = _texto(dados.get("loja"), 60)
    if not loja:
        return jsonify({"erro": "Informe a loja."}), 400

    itens_brutos = dados.get("itens")
    if not isinstance(itens_brutos, list):
        return jsonify({"erro": "Envie a lista de itens."}), 400

    itens = [
        _sanitizar_item(i) for i in itens_brutos[:200] if isinstance(i, dict)
    ]
    itens = [i for i in itens if i["nome"]]
    if not itens:
        return jsonify({"erro": "Nenhum item válido na solicitação."}), 400

    layout = _texto(dados.get("layout"), 30)
    if layout not in LAYOUTS_DISPONIVEIS:
        layout = "padrao"

    registro = {
        "loja": loja,
        "empresa": _texto(dados.get("empresa"), 60),
        "solicitante": _texto(dados.get("solicitante"), 60),
        "layout": layout,
        "status": "pendente",
        "itens": itens,
    }

    try:
        try:
            resultado = supabase.table(TABELA_SOLICITACOES).insert(registro).execute()
        except Exception as erro_coluna:
            # Banco ainda sem a coluna "empresa" (sql/erp_conexoes.sql não rodou):
            # salva sem ela para não perder o pedido.
            if "empresa" not in str(erro_coluna):
                raise
            registro.pop("empresa", None)
            resultado = supabase.table(TABELA_SOLICITACOES).insert(registro).execute()
        novo_id = resultado.data[0].get("id") if resultado.data else None
        return jsonify({"ok": True, "id": novo_id, "itens": len(itens)}), 201

    except Exception as erro:
        print("ERRO AO SALVAR SOLICITAÇÃO:", erro)
        return jsonify({
            "erro": "Não foi possível salvar a solicitação. A fila continua no seu aparelho."
        }), 500


@app.route("/api/solicitacoes", methods=["GET"])
def listar_solicitacoes():
    if supabase is None:
        return _supabase_indisponivel()

    status = _texto(request.args.get("status", "pendente"), 12).lower()
    loja = _texto(request.args.get("loja"), 60)

    try:
        consulta = (
            supabase.table(TABELA_SOLICITACOES)
            .select("*")
            .order("criado_em", desc=True)
            .limit(100)
        )
        if status in STATUS_SOLICITACAO:
            consulta = consulta.eq("status", status)
        if loja:
            consulta = consulta.eq("loja", loja)

        resultado = consulta.execute()
        return jsonify({
            "solicitacoes": resultado.data or [],
            "capacidade": CAPACIDADE_TAMANHO,
        })

    except Exception as erro:
        print("ERRO AO LISTAR SOLICITAÇÕES:", erro)
        return jsonify({"erro": "Não foi possível carregar as solicitações."}), 500


@app.route("/api/solicitacoes/<id_solicitacao>/status", methods=["POST"])
def atualizar_status_solicitacao(id_solicitacao):
    if supabase is None:
        return _supabase_indisponivel()

    if not _UUID.match(id_solicitacao):
        return jsonify({"erro": "Identificador inválido."}), 400

    dados = request.get_json(silent=True) or {}
    status = _texto(dados.get("status"), 12).lower()
    if status not in STATUS_SOLICITACAO:
        return jsonify({"erro": "Status inválido."}), 400

    alteracao = {"status": status}
    if status == "impresso":
        alteracao["impresso_em"] = datetime.now(timezone.utc).isoformat()

    try:
        supabase.table(TABELA_SOLICITACOES).update(alteracao).eq(
            "id", id_solicitacao
        ).execute()
        return jsonify({"ok": True})

    except Exception as erro:
        print("ERRO AO ATUALIZAR SOLICITAÇÃO:", erro)
        return jsonify({"erro": "Não foi possível atualizar a solicitação."}), 500


# ============================================================
# EXECUÇÃO
# ============================================================

if __name__ == "__main__":
    app.run(
        debug=True
    )
