# GFSC v2 • Relatório de otimização por bloco

Medição de 17/12/2026 para a [F5 do plano de implementação](scene-storage-implementation.pt-BR.md). Node 24.11.0 em AMD Ryzen 7 5700X. As cenas são as mesmas da F3 e da F4.

## Como reproduzir

No GameForgeJS.Tools, executar `node scripts/scene-compression.cjs`. A opção `--json` inclui os custos de todos os candidatos disponíveis por bloco e a representação escolhida. O script exige os seis projetos. Usar GAMEFORGEJS_ROOT, GAMEFORGEJS_DEMOS_ROOT e HIGHLAND_ROOT se as pastas não estiverem lado a lado.

## Tamanho e consultas

Bytes medidos. JSON minificado por JSON.stringify e GZIP padrão do node:zlib sobre esse texto. Os dois formatos GFSC incluem cabeçalho, diretório, índices e dicionários. As duas últimas colunas medem bytes pedidos à fonte para abrir e consultar todos os IDs. Assets externos ficam fora da comparação.

| Cena | JSON min. | JSON + GZIP | GFSC v1 | GFSC v2 | IDs v1 | IDs v2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| hearthvale | 378.774 | 23.927 | 378.990 | 45.971 | 119.031 | 11.361 |
| street | 111.513 | 10.560 | 111.271 | 19.843 | 51.763 | 7.765 |
| meadow | 34.873 | 5.867 | 35.294 | 10.786 | 7.451 | 2.238 |
| gallery | 24.252 | 3.139 | 24.591 | 6.582 | 9.092 | 2.417 |
| shrine | 5.221 | 1.160 | 5.526 | 2.296 | 2.554 | 1.109 |
| first | 7.750 | 1.425 | 8.012 | 2.883 | 4.738 | 1.876 |
| second | 7.758 | 1.393 | 8.018 | 2.823 | 4.826 | 1.842 |
| boss | 6.076 | 1.367 | 6.362 | 2.851 | 3.769 | 1.773 |
| **Total** | **576.217** | **48.838** | **578.064** | **94.035** | **203.224** | **30.381** |

Dos 77 blocos, 64 usaram LZ, 9 dicionário com repetições e 4 registros compactos. Na soma, a v2 reduziu 83,7% do tamanho da v1 e 85,1% dos bytes solicitados para IDs. GZIP integral foi menor em todas as cenas. A leitura seletiva não reduz o download quando o navegador já recebeu o arquivo inteiro.

## Custo de leitura

Tempo em milissegundos, mediana / p95, com fonte em memória já aberta. Foram 10 aquecimentos e 50 amostras por operação. ReadJSON inclui validação do documento. O teste de IDs executa Query, Select e ToArray. Não inclui disco, rede, instanciação nem renderização.

| Cena | ReadJSON v1 | ReadJSON v2 | IDs v1 | IDs v2 |
| --- | ---: | ---: | ---: | ---: |
| hearthvale | 5,417 / 7,474 | 5,018 / 5,400 | 1,761 / 1,859 | 1,520 / 1,740 |
| street | 1,569 / 1,962 | 1,595 / 1,982 | 0,654 / 0,820 | 0,631 / 0,818 |
| meadow | 0,382 / 0,512 | 0,443 / 0,619 | 0,096 / 0,116 | 0,101 / 0,157 |
| gallery | 0,362 / 0,507 | 0,397 / 0,555 | 0,125 / 0,188 | 0,132 / 0,151 |
| shrine | 0,083 / 0,148 | 0,093 / 0,114 | 0,036 / 0,049 | 0,040 / 0,051 |
| first | 0,139 / 0,176 | 0,140 / 0,220 | 0,061 / 0,068 | 0,069 / 0,089 |
| second | 0,123 / 0,128 | 0,139 / 0,203 | 0,062 / 0,066 | 0,068 / 0,085 |
| boss | 0,095 / 0,127 | 0,111 / 0,187 | 0,047 / 0,064 | 0,055 / 0,080 |

## Decisão

Manter a compilação otimizada como opção explícita. O ganho observado foi em volume de dados. A mediana da leitura completa aumentou em sete cenas. Estes tempos de uma execução local não demonstram uma vantagem geral de latência. A escala de um milhão de nós da seção 8 do plano ainda precisa de medição específica.
