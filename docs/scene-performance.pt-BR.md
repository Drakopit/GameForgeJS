# Desempenho de cenas • JSON e GFSC após F8

18 de dezembro de 2026 · [Registro de implementação](scene-storage-implementation.pt-BR.md)

**Recomendação.** Manter JSON como padrão para carga integral. O binário otimizado entrega uma redução expressiva de bytes quando o servidor envia os arquivos como estão. Com gzip aplicado aos dois formatos, o JSON publicado foi menor em todos os projetos. Validar GFSC separadamente para leitura seletiva e streaming.

## Distribuição gerada em Tools

Cópias publicadas com o mesmo runtime, parâmetros padrão de JSON e `--scenes binary` otimizado sem índice espacial. Somente os arquivos de cena, sem texturas, modelos, scripts e outros recursos. Gzip por arquivo com `node:zlib` para estimar transferência. O servidor do teste não comprime. A coluna de redução compara os arquivos publicados sem gzip.

| Projeto | Cenas | JSON B | GFSC B | Redução | JSON gzip B | GFSC gzip B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Highland Tactics 3D | 39 | 9896710 | 607334 | 93,9% | 399713 | 418946 |
| Neon Rain Street | 1 | 244331 | 19843 | 91,9% | 13335 | 16441 |
| Meadow Ruins | 1 | 95355 | 10786 | 88,7% | 7968 | 8354 |
| Shader Pack | 1 | 51898 | 6582 | 87,3% | 3818 | 5297 |
| Cinematic Intro | 1 | 12952 | 2296 | 82,3% | 1435 | 1802 |
| Platform Adventure | 3 | 41124 | 8557 | 79,2% | 4960 | 6856 |
| **Total** | **46** | **10342370** | **655398** | **93,7%** | **431229** | **457696** |

Highland domina o total. A redução individual variou de 79,2% a 93,9%. Com gzip, o GFSC somou 26.467 bytes a mais (+6,1%). O JSON distribuído conserva a formatação autoral. A comparação minificada está abaixo.

## Oito cenas de referência em memória

Cada célula de tempo indica **mediana / p95 em ms**. Node v24.11.0, 10 aquecimentos e 50 medições por método e cena, ordem alternada por rotação. Arquivos já em memória. JSON inclui conversão UTF-8 e parse. GFSC inclui abrir, validar, reconstruir e fechar. A etapa de documento inclui também a criação de SceneDocument com prefabs externos pré-carregados. Os dados expandidos e as projeções de IDs foram comparados ao JSON em cada método. A v3 usa células de 16 unidades. A rodada final começou e terminou com cerca de 17,5 GiB de RAM livre, após encerrar os benchmarks gráficos. As medições preliminares sob pressão de memória foram descartadas.

| Cena | JSON | GFSC | JSON + doc | GFSC + doc | v3 + doc |
| --- | ---: | ---: | ---: | ---: | ---: |
| hearthvale | 2,218 / 2,318 | 5,263 / 5,869 | 2,847 / 3,034 | 5,880 / 6,848 | 6,898 / 7,772 |
| street | 0,673 / 0,730 | 1,676 / 1,941 | 4,477 / 5,122 | 5,486 / 6,394 | 6,068 / 6,786 |
| meadow | 0,221 / 0,256 | 0,490 / 0,582 | 0,309 / 0,343 | 0,579 / 0,669 | 0,654 / 0,701 |
| gallery | 0,164 / 0,186 | 0,443 / 0,508 | 0,185 / 0,209 | 0,461 / 0,528 | 0,685 / 0,743 |
| shrine | 0,038 / 0,053 | 0,127 / 0,181 | 0,045 / 0,060 | 0,133 / 0,196 | 0,241 / 0,276 |
| first | 0,048 / 0,059 | 0,179 / 0,229 | 0,061 / 0,082 | 0,190 / 0,240 | 0,540 / 0,584 |
| second | 0,048 / 0,063 | 0,174 / 0,198 | 0,058 / 0,077 | 0,183 / 0,208 | 0,509 / 0,573 |
| boss | 0,040 / 0,044 | 0,146 / 0,195 | 0,048 / 0,051 | 0,153 / 0,203 | 0,367 / 0,413 |

### Tamanhos e leitura seletiva de IDs

Tamanhos em bytes. A primeira coluna numérica mostra JSON minificado e o mesmo conteúdo com gzip. A projeção em JSON percorre o documento inteiro. GFSC abre a fonte e lê apenas os intervalos necessários. Os bytes são pedidos ao leitor local, sem HTTP.

| Cena | Min / gzip | v1 | Otimizado | v3 | IDs JSON | IDs GFSC | Bytes IDs GFSC |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| hearthvale | 378774 / 23927 | 378990 | 45971 | 69338 | 2,249 / 2,420 | 1,631 / 2,126 | 11361 |
| street | 111513 / 10560 | 111271 | 19843 | 36738 | 0,691 / 0,750 | 0,728 / 0,940 | 7765 |
| meadow | 34873 / 5867 | 35294 | 10786 | 11564 | 0,225 / 0,243 | 0,158 / 0,203 | 2238 |
| gallery | 24252 / 3139 | 24591 | 6582 | 12447 | 0,174 / 0,199 | 0,184 / 0,215 | 2417 |
| shrine | 5221 / 1160 | 5526 | 2296 | 4263 | 0,041 / 0,052 | 0,080 / 0,118 | 1109 |
| first | 7750 / 1425 | 8012 | 2883 | 10790 | 0,051 / 0,063 | 0,112 / 0,142 | 1876 |
| second | 7758 / 1393 | 8018 | 2823 | 10363 | 0,051 / 0,058 | 0,110 / 0,139 | 1842 |
| boss | 6076 / 1367 | 6362 | 2851 | 7426 | 0,044 / 0,057 | 0,095 / 0,100 | 1773 |

A projeção GFSC reduziu a mediana em Hearthvale e Meadow. Em Hearthvale foram necessários 11.361 dos 45.971 bytes. Nas demais cenas, a economia de leitura não compensou o custo de abrir e consultar o arquivo nesse teste em memória.

## Inicialização no Edge

Ryzen 7 5700X, 32 GiB, Windows 10.0.26300, Edge headless 159.0.4402.55, ANGLE Direct3D 11 com RTX 3060. Viewport 960 × 540, escala 1, semente de Math.random 12345. Bases locais GameForgeJS 7338aae, Tools 57e7dfd, Demos 17905bd e Highland 622c3bb, incluindo F0–F8 locais sem commit.

**Cobertura.** Seis projetos, 36 pares por condição de cache e 144 aberturas válidas. A rodada definitiva usa Neon Rain Street com `?quality=low` nos dois formatos, sem alterar a cena autoral. As demais demos usam o perfil padrão. Tentativas interrompidas, sem pares completos, não entram nas tabelas. A série em SwiftShader foi descartada. Meadow Ruins exigiu a preparação dos assets locais. Shader Pack precisou de uma janela maior para o primeiro frame. O resultado em Neon não permite inferir o tempo de abertura ou a estabilidade do preset alto.

**Protocolo.** Servidor local sem compressão HTTP, com cache de uma hora. Seis pares por projeto com ordem alternada dos formatos. Cada formato começa em contexto novo e reabre em outra página do mesmo contexto. A coluna de cache conta, em seis reaberturas de cada formato, quantas tiveram transferência zero de todas as cenas. O navegador pode descartar recursos. A reabertura de Neon transferiu a cena de novo no último par de ambos os formatos. Não assumir que os demais recursos estavam em cache.

O primeiro frame termina no PostUpdate após desenho e GUI. O relógio começa na navegação e não espera a apresentação física pela GPU. Cenas prontas indica a última entrega de cena a AssetManager. A amostra de heap JS no primeiro frame exclui VRAM e não representa o pico. O p95 agrupa dez intervalos iniciais de cada abertura fria, sem percurso. Onde há traço, o teste parou no primeiro frame. O verificador compara nível, tamanho dos canvas, IDs de recursos, contagens de nós e total de bytes de cena. Verifica também erros de console e admite o 404 de favicon.ico.

**Leitura das tabelas.** Valores em ms, na ordem JSON / GFSC. Primeiro frame, reabertura, cenas prontas e OnStart são medianas. Cenas prontas, OnStart e p95 são da rodada fria. Os deltas usam GFSC menos JSON dentro de cada par. Sinal positivo indica que o binário demorou mais. Com seis pares, interpretar diferenças pequenas como inconclusivas. A primeira navegação de cada navegador foi JSON. Custos iniciais de driver, compilação e caches podem favorecer a segunda navegação. As primeiras aberturas de Shader Pack (86,2 s), Meadow (26,1 s), Neon (13,1 s) e Highland (4,4 s) foram mantidas.

| Projeto | 1º frio | Reabertura | Cache integral de cenas | Cenas prontas | OnStart | p95 inicial |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Highland | 1360,3 / 1434,1 | 1026,3 / 1119,9 | 6 / 6 | 705,7 / 813,9 | 224,3 / 236,3 | 118,2 / 118,7 |
| Neon Rain Street | 1405,8 / 1380,7 | 1202,8 / 1248,3 | 5 / 5 | 389,5 / 475,1 | 274,7 / 281,1 | — |
| Meadow Ruins | 2849,1 / 2811,6 | 2719,4 / 2701,7 | 6 / 6 | 380,9 / 396,5 | 1436,9 / 1445,8 | — |
| Shader Pack | 1083,2 / 1096,6 | 983,3 / 957,3 | 6 / 6 | 284,8 / 294,3 | 78,0 / 78,0 | — |
| Cinematic Intro | 369,1 / 376,7 | 257,5 / 259,9 | 6 / 6 | 298,6 / 304,9 | 34,7 / 33,0 | 17,0 / 16,9 |
| Platform Adventure | 542,5 / 548,0 | 471,2 / 450,6 | 6 / 6 | 230,1 / 235,0 | 10,7 / 10,2 | 17,0 / 17,2 |

| Projeto | Δ frio [mín … máx] | Δ reabertura [mín … máx] | Heap MiB |
| --- | ---: | ---: | ---: |
| Highland | 76,6 [-3215,6 … 217,3] | 103,1 [7,7 … 252,6] | 54,8 / 57,1 |
| Neon Rain Street | -38,5 [-11693,8 … 76,5] | 12,8 [-162,8 … 170,3] | 85,1 / 86,5 |
| Meadow Ruins | -46,3 [-23240,0 … 34,5] | -56,3 [-124,0 … 22,4] | 197,5 / 199,9 |
| Shader Pack | 10,2 [-85007,6 … 24,8] | -8,3 [-117,5 … 15,7] | 52,3 / 52,8 |
| Cinematic Intro | 0,5 [-1744,6 … 16,8] | 3,9 [-20,9 … 14,1] | 10,2 / 8,7 |
| Platform Adventure | 7,6 [-138,1 … 58,4] | -27,9 [-87,6 … 14,5] | 5,4 / 6,0 |

A mediana fria foi menor com JSON em quatro projetos e com GFSC em dois. Em todos os projetos houve pares frios com vantagem para cada formato. O resultado não sustenta uma troca geral de padrão. Em Neon e Meadow, os recursos além das cenas somaram, respectivamente, 50,82 e 69,14 MiB no primeiro frame. Reduzir os bytes das cenas tem impacto limitado nesses dois jogos.

**Highland, Hearthvale offline.** Na cópia temporária, incluir network no pacote e aceitar também a extensão binária no filtro de LevelScenes.js. Aplicar os mesmos dois ajustes nos dois formatos. Os fontes do jogo permanecem intactos. As 39 cenas foram carregadas e os demais recursos somaram aproximadamente 17,68 MiB no primeiro frame. O cache quente registrou zero bytes de transferência das cenas.

A mediana das diferenças pareadas, GFSC menos JSON, foi +76,6 ms a frio (mínimo −3215,6 e máximo +217,3) e +103,1 ms com cache (mínimo +7,7 e máximo +252,6). A primeira navegação JSON levou 4,4 s e foi mantida. Há pouca amostragem e grande dispersão. Não extrapolar para outras plataformas ou redes.

## Repetição e continuidade

Em GameForgeJS.Tools, os arquivos consolidados estão em `docs/benchmarks/2026-12-18/startup.json` e `reads.json`. Cada projeto registra o instante de sua série. Recalcular o relatório salvo não executa os jogos.

```powershell
node scripts/scene-performance-report.cjs docs/benchmarks/2026-12-18/startup.json docs/benchmarks/2026-12-18/reads.json
```

Para uma nova rodada, usar nomes de saída livres. Executar uma linha por vez sem Play simultâneo, com os projetos irmãos e os assets presentes. Se faltarem os recursos de Meadow, preparar com `node ../GameForgeJS.Demos/examples/meadow-ruins-3d/scripts/fetch-assets.mjs`. O script da demo consulta o Poly Haven, valida checksums e deriva assets locais. A engine publicada permanece independente desse processo.

```powershell
node scripts/scene-read-performance.cjs | Set-Content -Encoding utf8 reads.json
node scripts/scene-performance.cjs highland.json 6 HighlandTactics3D
node scripts/scene-performance.cjs street.json 6 neon-rain-street-3d --first
node scripts/scene-performance.cjs meadow.json 6 meadow-ruins-3d --first
node scripts/scene-performance.cjs gallery.json 6 shader-pack-3d --first
node scripts/scene-performance.cjs intro.json 6 cinematic-intro-3d
node scripts/scene-performance.cjs platform.json 6 platform-adventure-2d
node scripts/scene-performance-report.cjs highland.json reads.json street.json meadow.json gallery.json intro.json platform.json
```

O script de navegador aceita uma pasta ou uma lista separada por vírgulas e usa todos os projetos se omitida. O modo `--first` termina no primeiro frame. Na série inicial de Highland, o teste usou consulta periódica aos tempos internos da página. Nas séries seguintes, o coletor recebeu os mesmos relógios pelo evento de console do último frame medido. A coleta não inclui o tempo do transporte para Node.

### Incidente no Play do Neon Rain Street

O log do aplicativo desktop mostra o carregamento dos assets e a inicialização da engine antes da falha. O primeiro erro de link identifica mais unidades de textura no fragment shader que o limite de 16 do contexto. O caminho de recuperação em [WebGL3DRenderer](../src/3d/Render3D/Renderer/WebGL3DRenderer.js) tenta retirar sombras de contato, depois sombras locais e iluminação em clusters. Esse comportamento já existia na revisão 7338aae. A primeira mensagem sozinha não explica a sequência de erros de compilação sem diagnóstico útil em água, partículas, pós-processamento e outros shaders.

O Windows recusou uma criação de processo com o erro 1455 durante a tentativa gráfica. Mesmo após encerrar o Edge de teste, o processo de GPU do WebView2 ligado ao Editor desktop passou de 5,4 para 23,6 GiB de memória privada em cerca de um minuto. Os valores medem memória privada do processo, sem determinar o consumo de VRAM. Não há evidência suficiente para atribuir todas as falhas ao limite de texturas ou confirmar perda do contexto. A área 3D e três ciclos de Play e Stop do template 3D funcionaram no Editor web com RTX 3060. O teste do template não cobre a cena Neon no aplicativo desktop.

O Play nesta configuração lê a cena JSON. A F8 converte cenas no Publish. A alteração da F7 no renderizador acrescenta ReleaseSceneItem, invocado pelo adaptador de streaming na remoção de objetos. O nível da demo usa BuildFromScene. Não foi identificada mudança F7/F8 no código que compila as variantes. Para investigação posterior, coletar webglcontextlost, isContextLost(), samplers ativos, dimensões e vida útil dos alvos de renderização e memória do processo gráfico por fase. Comparar usando a mesma máquina e preset, sem outro Play ou benchmark simultâneo. Não adicionar regras específicas de Neon ao Editor.

### Texturas glTF e tempo de abertura em 18/12/2026

O [ModelMeshFactory](../src/3d/Model/ModelMeshFactory.js) já compartilhava a geometria, mas recriava texturas ao montar cada instância. Cada objeto Texture mantinha uma carga de imagem e um upload próprios por contexto. No primeiro frame em low, só o mapa de cor das janelas da fábrica apareceu 127 vezes. Os uploads assíncronos continuavam depois do primeiro frame. O teste anterior de 24 aberturas até o primeiro frame não capturava esse crescimento. Há evidência de duplicação em massa, sem demonstrar vazamento por tempo indefinido.

A correção usa WeakMap por registro de imagem do modelo e distingue filtros, repetição, inversão vertical e espaço de cor. Os materiais continuam independentes. Para personalizar uma textura de uma única instância, atribuir outra Texture ao material em vez de alterar a compartilhada. A carga pendente, o descarte por contexto e a separação das opções estão cobertos em [texture-sources.test.mjs](../test/texture-sources.test.mjs). Nenhuma dependência nova ou regra específica da demo entrou no runtime ou no Editor.

Execuções individuais instrumentadas em Edge isolado, ANGLE D3D11, RTX 3060 e cena JSON. A coluna de imagens conta criações de Image para URLs no primeiro frame, mesmo quando o navegador usa cache. Os 112 grupos observados usam nome de arquivo e opções e podem agrupar fontes distintas. A memória é privada do subprocesso gráfico, em MiB. Os cortes são limites observados durante crescimento e não representam o pico que o jogo atingiria.

| Versão | Preset e janela | Imagens | Primeiro frame | Memória e resultado |
| --- | --- | ---: | ---: | --- |
| Anterior | low 960 × 540 | 1.722 | 11,56 s | 2.374 no corte |
| Corrigida | low 960 × 540 | 116 | 11,61 s | pico 1.386 |
| Anterior | high 960 × 540 | sem contador | 15,38 s | 2.374 no corte |
| Corrigida | high 960 × 540 | 116 | 15,47 s | pico 1.554 |
| Corrigida | high 1920 × 1080 | 116 | 15,55 s | pico 1.923, última amostra em jogo 1.690 |

Em Full HD, a cena avançou do frame 13 ao 1.012 nos 35 segundos de observação após consultar o contexto. Nenhum erro de console ou perda de contexto. Dez avisos de limite de 16 unidades de textura por fragment shader acionaram a recuperação com menos sombras. Esse limite independe da quantidade de VRAM. O sucesso com os mesmos avisos mostra que eles sozinhos não explicam a cascata do desktop. A pressão de memória é uma hipótese forte para a cascata, sem confirmação da causa de cada erro vazio.

A pausa inicial continua. Em high a 960 × 540, 52 chamadas síncronas de criação de programa, incluindo tentativas com falha e espera pelo driver, somaram 14,35 s antes do primeiro frame de 15,47 s. Variantes adicionais também são criadas durante o percurso. A correção reduz trabalho duplicado de textura e preserva a qualidade selecionada. Os tempos de JSON e GFSC acima são anteriores à correção.

**Para Claude.** As medições dos seis jogos e a correção de texturas estão concluídas. A suíte da engine passou em 731 testes e os 335 arquivos de tipos conferem. Para repetir no Windows, executar em GameForgeJS.Tools `node scripts/neon-profile.cjs neon-hd quality=high 35 1920` com nome inédito. O script grava `profile-neon-hd.log` e encerra o Edge temporário acima de 2.304 MiB privados do processo gráfico ou abaixo de 7 GiB de memória física livre ou de margem de compromisso. A amostragem permite picos entre leituras. Não executar durante outro Play.

Falta validar Play e Stop no WebView2 desktop apontando para a engine corrigida, com monitoramento de memória. Se ainda houver falha, registrar a perda de contexto e comparar os processos do Editor e do jogo. Investigar separadamente a criação síncrona de shaders e a escolha de variantes dentro do limite de samplers. Antes de promover GFSC, ampliar os pares e alternar o formato inicial por processo.
