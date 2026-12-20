# GameForgeJS • Plano de implementação de cenas binárias e streaming

**GFSC v1, v2 e v3 experimentais · F0–F8 implementadas · Medições de 18 de dezembro de 2026**

O objetivo é abrir uma cena, descobrir quais dados ela contém e ler apenas os blocos necessários para uma tarefa. O primeiro marco entrega uma cena compilada que roda no navegador sem o editor. O último permite entrar e sair de regiões sem manter o mundo inteiro instanciado.

O formato editável continua sendo `.gfscene.json`. A compilação é opcional e produz artefatos descartáveis. Projetos atuais continuam funcionando sem recompilação. O registro abaixo descreve o código entregue. As seções numeradas mantêm o plano de evolução, incluindo recursos ainda sem implementação.

## Registro de implementação para continuidade

### Continuidade da paridade visual • 20 de dezembro de 2026

Base de código para o Claude em GameForgeJS master f13e1bd, GameForgeJsEditor main 77f0057, GameForgeJS.Demos master eb76624, GameForgeJS.OnlineServer master 7cfffa7 e GameForgeJS.Tools master 302d6e3. Consultar a [auditoria atual](https://github.com/Drakopit/GameForgeJS.Tools/blob/master/docs/demo-editor-audit.pt-BR.md) e as pranchas [Edge](https://github.com/Drakopit/GameForgeJS.Tools/blob/master/docs/demo-parity-2d.jpg) e [WebView2](https://github.com/Drakopit/GameForgeJS.Tools/blob/master/docs/demo-parity-2d-desktop.jpg). O histórico abaixo descreve as etapas anteriores.

- Tactical RPG usa a posição dos pés na célula, orientação do prefab, contornos do tabuleiro e ordenação por profundidade. A torre encobre o arqueiro como no Play. Route Atlas usa os vínculos entre os nós e o estilo da cena. Um teste move os pontos e omite destinos ocultos ou ausentes. Manter os comportamentos genéricos no Editor.
- O campo `UIElement.fontWeight` controla o peso da fonte. Zero preserva o padrão do tipo e a skin mantém prioridade. Storm Foundry usa UICanvas para assinatura, título, subtítulos e preset ativo. O painel interativo, a versão compacta e a telemetria continuam no jogo.
- Fighting compartilha piso, painéis de vida e energia, nomes, cronômetro e anúncios de rodada com a Prévia. A interface compacta, combos e ajuda continuam específicos da execução. O botão de ajuda foi deslocado para liberar o placar. Cinematic Crossing tem margens de terreno ampliadas e cabo da ponte editável. O mensageiro e a câmera já vêm da cena.
- A Prévia usa a câmera da cena sem executar os scripts do jogo. As 14 demos 2D têm capturas no Edge responsivo, no tamanho da cena e no Editor desktop com WebView2. O erro médio absoluto (MAE) compara canais RGB em 160 × 90. Valores menores indicam maior semelhança. A taxa de sucesso dos testes não mede paridade de todos os estados.
- Em Fighting o MAE caiu de 11,31 para 1,61 em 960 × 540 e de 14,36 para 7,67 no desktop. Storm Foundry passou de 9,42 para 4,99 em 1280 × 800, mas subiu de 11,27 para 12,29 na janela responsiva e de 10,02 para 10,84 no desktop.
- Cinematic Crossing posiciona a câmera ao iniciar, reiniciar e redimensionar. O UICanvas da cena mostra título, estado, faixas e diálogo. O teste confere o texto inicial contra o primeiro evento, a câmera antes da atualização, o skip e a volta à exploração. MAE responsivo 21,26, tamanho da cena 18,41 e desktop 20,78. A transição inicial afeta a amostragem normal. Com GF_PARITY_CROSSING_1S=1 e GF_PARITY_AUTHORED_SIZE=1 em Tools, a amostra separada após 60 passos de 1/60 s deu 4,57 em ambos os hosts. O mensageiro e o zoom já se moveram.
- Online Sandbox usa camera2D.target, anchor e clampY, céu fixo com Data.fixedToCamera e Sprite.render.useFrameSize. O jogador nasce apoiado em y=374 com colisor de 22 × 42 e sprite de 32 × 32 em escala 1,5. O painel da sala usa dados da partida. Manter world.gfscene.json idêntico em Demos e OnlineServer. Conferidos os arquivos, dois clientes em servidor local, descarte e 1.800 passos C#/JS. O MAE caiu de 16,53 para 10,85 na janela responsiva, de 13,30 para 4,25 no tamanho da cena e de 17,91 para 12,50 no desktop.
- Puzzle Battle usa o UICanvas para título, placares e textos centrais. Em 800 × 600 as células têm 32 px e o MAE caiu de 8,33 para 4,25. A centralização em tela larga ainda desloca os tabuleiros. O MAE subiu de 13,05 para 14,09 na janela responsiva e de 13,26 para 14,26 no desktop. Peças em queda, fusões, retratos pequenos e toque dependem da execução.
- Platform Adventure usa o painel das três cenas para vida, dano recente, ação, ataque, defesa, mochila e pontos de habilidade. UIElement.imageRegion recorta um quadro do retrato com validação de limites. O atlas da skin mantém seu próprio recorte. Na primeira fase o MAE caiu de 9,39 para 1,84 nos dois modos do Edge e de 15,08 para 8,22 no desktop. Combos, flashes e menus interativos continuam no Play.
- Platform Adventure e Fighting agora chamam context.scenes.Load. Alterar LEVEL_HANDLER.index antes de marcar Next travava saltos entre fases. Testados o retorno ao menu de Fighting e o seletor de Platform Adventure com progresso desbloqueado em memória. Em Tools, GF_PARITY_PLATFORM_PHASE=second ou boss seleciona a cena e confere a classe do Play. MAE na segunda fase e no chefe de 1,65 e 1,24 no Edge, 8,63 e 7,48 no WebView2. O primeiro inimigo da segunda fase começa acima da câmera e cai durante o jogo.
- Passaram 741 testes do runtime, 931 do Editor, 83 das demos e 35 de integração. Conferidas 351 declarações. As 34 demos passaram na verificação de cenas e limites de responsabilidade. O teste de coleta de lixo precisou de repetição isolada. Uma rodada desktop foi interrompida com 7.653 MiB disponíveis e repetida acima do limite de 9.216 MiB com a proteção ativa.

**Próximas verificações.** Comparar os tabuleiros de Puzzle Battle na mesma proporção de janela, validar a persistência de desbloqueios e saves antigos de Platform Adventure, conferir os modos compactos de Fighting e Storm Foundry, seleção e comandos nos mapas. Preservar as medições das 20 demos 3D como histórico até repetir o Play por cena. Os 16 avisos de créditos continuam pendentes.

### Prévia 2D e comparação com o Play • 19 de dezembro de 2026

Esta etapa usou GameForgeJS master com o runtime bb84cde, GameForgeJsEditor main c0142e9, GameForgeJS.Demos master 6c12bfe, GameForgeJS.Tools master f39e91e e GameForgeJS.OnlineServer master 036a024. A rodada anterior foi publicada em 53bd028, 3dd2963, 371e170, c5cc1e7 e 036a024 respectivamente.

No Editor 2D, abrir **Prévia**. O quadro usa a resolução do projeto, com limite de 4096 pixels no lado maior, sem grade, seleção, tonalidade de colisão ou caixas auxiliares. A câmera da edição permanece onde estava. A prévia desenha dados da cena no tempo inicial. Scripts de jogo, efeitos dinâmicos e a simulação continuam no Play.

- O runtime lê `UICanvas.initialData` e mantém a prioridade dos valores passados pelo jogo. `UIElement.activateOnPress` antecipa a ação para o início do toque sem repeti-la ao soltar. Por padrão o botão continua ativado ao soltar. Tipos gerados em Tools e incorporados ao IntelliSense do Editor. Sem dependências novas.
- Addons, Movement Collision, Component Adventure e Touch Garden usam HUD da cena. As duas fases de Platformer têm dados iniciais para os vínculos. Em Touch Garden preservar o disparo imediato ao reiniciar ou abrir ajuda.
- Boss Patterns e Route Atlas leem `settings.camera2D.insets` e compartilham `GameViewport.FitWorld` com o Editor. O ajuste compacto preserva o acompanhamento horizontal na arena. Cinematic Crossing usa centro e área de enquadramento da cena, céu em coordenadas da tela e mensageiro composto por formas. Platform Adventure inicia o herói sobre o piso nas três cenas. A câmera preserva as margens do tabuleiro de Tactical RPG.

Foram verificadas as 14 demos 2D no Editor desktop debug com WebView2 159.0.4402.72 e no Edge, com janela responsiva e também com a resolução de projeto no Edge. Em Tools, consultar [tabela, comandos e pendências por demo](https://github.com/Drakopit/GameForgeJS.Tools/blob/f39e91e826bf5b3b7d27e9a25badb29502441c8a/docs/demo-editor-audit.pt-BR.md), [prancha desktop](https://github.com/Drakopit/GameForgeJS.Tools/blob/f39e91e826bf5b3b7d27e9a25badb29502441c8a/docs/demo-parity-2d-desktop.jpg) e [prancha web](https://github.com/Drakopit/GameForgeJS.Tools/blob/f39e91e826bf5b3b7d27e9a25badb29502441c8a/docs/demo-parity-2d.jpg). Cada par representa um instante. A captura de janela protegida usa pixels visíveis, sujeitos à escala de apresentação. Comparar o MAE dentro de cada ambiente.

Passaram 739 testes do runtime, 927 do Editor, 83 de Demos, 199 de Tools e 35 de integração. As 14 demos 2D passaram pelo teste de navegador em fonte e build. Contratos dos 36 projetos sem erros, com 16 avisos de créditos.

**Aceite visual ainda aberto.** Conferir a sequência de Cinematic Crossing no mesmo instante, HUD e efeitos de Fighting, sala e câmera de Online Sandbox, peças de Puzzle Battle, HUD de Platform Adventure, rotas e seleção de Route Atlas, unidades de Tactical RPG e interface e partículas de Storm Foundry. As fases secundárias e estados interativos precisam de validação própria. As 20 demos 3D mantêm os resultados da rodada anterior. Não usar a aprovação dos testes de abertura como aceite visual de todas as cenas.

### Histórico publicado em 53bd028 • 19 de dezembro de 2026

Esta seção atualiza a base publicada abaixo. A tabela e a prancha 2D atuais estão no checkout irmão de GameForgeJS.Tools, em docs/demo-editor-audit.pt-BR.md e docs/demo-parity-2d.jpg. As 14 comparações foram refeitas no Editor web em Edge. O teste aguarda a decodificação das imagens e rejeita relógio inválido ou recorte negativo. As 14 demos 2D também entraram no Play no Editor desktop debug com WebView2 159.0.4402.55. A prancha demo-parity-2d-desktop.jpg fica em Tools/docs. Para repetir, usar node tests/demo-parity.cjs --desktop seguido de um único ID. O teste fecha o Hub e usa a captura da câmera visível quando o WebView2 protege imagens locais contra leitura direta.

- Editor. O primeiro timestamp de animação podia anteceder a inicialização. Com −1,47 s em Fighting o recorte começava em X = −128. O primeiro delta agora é zero. O renderer descarta deltas inválidos, reconhece atores por corpo e quadro, aplica deslocamento vertical e usa o alvo cameraTarget para enquadrar o início do jogo.
- Fighting. Os dois lutadores aparecem. Piso e marcadores acompanham o deslocamento da arena. O MAE passou de 16,00 a 16,51 mesmo com a correção. A captura do Play inclui efeitos e HUD.
- Platform Adventure. As três fases usam o marcador editável para o jogador. Na primeira, o MAE passou de 34,46 a 22,76. Comparar as outras duas em execução. A gravidade já atuou quando o Play é capturado.
- Platformer. Duas camadas poligonais em cada fase substituem o desenho procedural de montanhas. O MAE passou de 15,80 a 9,78.
- Component Adventure. Origens, paredes, passagens, herói e slimes vêm dos nós de cena. Paredes usam o mesmo retângulo para desenho e colisão. Ao deslocar uma passagem, ajustar os dois segmentos de parede vizinhos. O MAE passou de 8,67 a 2,73. Sombras, vida e HUD ainda diferem.

Passaram 735 testes do runtime, 924 do Editor, 83 de Demos, 199 de Tools e 35 de integração. Após a conversão das salas foram repetidos os 25 testes de adaptadores e a integração. Fighting, Platform Adventure, Platformer, Component Adventure, Puzzle Battle, Boss Patterns, Sky Trail e Aether Observatory passaram no Edge em fonte e build. Os contratos dos 36 projetos passaram com 16 avisos de créditos. O teste de transição usa câmera simulada. A rodada não altera a API do runtime nem adiciona dependências.

Boss Patterns agora centraliza a arena quando a tela é mais larga e segue o jogador em telas estreitas. O teste em Tools preserva o quadro inteiro e mede também a área jogável no mesmo instante. MAE total e recortado de 22,84 e 0,70 em Boss Patterns, 22,98 e 1,51 em Route Atlas e 16,51 e 10,95 em Fighting. Sobreposições internas continuam na amostra.

Online Sandbox agora usa o servidor .NET local no teste de paridade. Antes das mudanças visuais o MAE contra a partida era 60,40. Com o fundo, terreno, cristais e jogador na prévia passou a 16,80. A cópia de scenes/world.gfscene.json em GameForgeJS.OnlineServer precisa acompanhar Demos. As faixas de terreno representam o estado inicial verificado por teste contra world.rules.json. O servidor continua responsável pelas alterações de blocos. Passaram os testes de protocolo, 1.800 passos cliente/C#, dois clientes, toque e build portátil. Em Tools, executar `dotnet build tests/online-motion` e `node tests/online-browser.cjs`.

Puzzle Battle. A cena declara as 16 peças iniciais, o painel e as poses dos dois lutadores. O layout desktop usa o centro dos tabuleiros e a posição do painel. Telas compactas preservam o encaixe responsivo. O carregador valida posições sobrepostas ou fora da grade. GemType e FighterState passaram para arquivos próprios. O MAE integral subiu de 10,92 para 13,12. A prévia de 800 × 600 representa o arranjo inicial. O Play de 1200 × 620 já fundiu peças azuis, tem blocos caindo e painéis de pontuação.

A comparação de Sky Trail agora seleciona a mesma pista no menu. O Editor exibia a câmera antiga e o jogo recalculava a órbita. Os quatro arquivos de cena passaram a declarar a pose de início e o jogo deriva a órbita dessa pose. MAE web contra a pista inicial de 45,47 antes e 5,06 depois. O valor anterior de 41,08 comparava o menu. Em Aether Observatory, a abertura usa a câmera da cena e os parâmetros do percurso ficam nos dados. O MAE web passou de 26,62 para 2,10. O único ajuste no código da engine nesta rodada foi solicitar willReadFrequently no canvas temporário que extrai as seis faces do céu. Os três avisos de leitura repetida desapareceram no novo teste de Sky Trail.

### Verificações 3D no desktop

- Sky Trail. O teste seleciona a pista do Editor no menu e confirma o identificador do recurso. MAE de 5,36 na pista inicial pelo WebView2. As quatro câmeras foram verificadas por teste de dados. Abrir as outras três pistas em execução continua pendente.
- Aether Observatory. MAE de 1,88 na abertura animada pelo WebView2. O Editor usa o instante inicial e o jogo avança a sequência durante a captura.
- Meadow Ruins. `node scripts/meadow-desktop.cjs` conferiu 479 desenhos, 107 objetos visíveis e 1.240.649 lâminas de grama nos dois lados. Dos 230.400 pixels, três diferiram em até um nível RGB.
- Neon Rain Street. `node scripts/neon-desktop.cjs` confirmou 32 modelos sem falhas na prévia, GFSC com coluna Health e um ciclo Play e Stop em qualidade alta. Primeiro quadro observado após 5.058 ms. Em 15 s de observação o relógio avançou 12,87 s, com compilação paralela e sem perda de contexto. Pico de 2.995 MiB privados do processo de GPU. Repetir ciclos e medir a estabilidade de quadros antes de concluir sobre desempenho.

Ainda falta conferir HUD, animações e estados de cada fase 2D, incluindo a abertura de Storm Foundry e a sequência de Cinematic Crossing. Revisar os efeitos temporais e a iluminação de Neon, Toon Adventure e Renderer. As medições de um quadro não garantem estabilidade. Os resultados desta seção prevalecem sobre a base publicada.

### Base publicada • 19 de dezembro de 2026

Este registro documenta a publicação anterior. A rodada de publicação encerrou a pedido do responsável. A paridade integral continua aberta. Os quatro commits de código formam uma base compatível. O commit que acrescenta esta nota é apenas documental.

| Repositório | Branch | Commit de código | Conteúdo |
| --- | --- | --- | --- |
| GameForgeJS | master | [02c3236](https://github.com/Drakopit/GameForgeJS/commit/02c3236) | Contratos do runtime, shaders assíncronos, leitura por colunas e CanvasShape2D |
| GameForgeJsEditor | main | [3df44e6](https://github.com/Drakopit/GameForgeJsEditor/commit/3df44e6) | Prévia 2D e 3D, materiais, explorador de cena, edição de shaders e declarações geradas de 02c3236 |
| GameForgeJS.Demos | master | [9fa211d](https://github.com/Drakopit/GameForgeJS.Demos/commit/9fa211d) | Galeria, assets CC0, Pólis, laboratórios, cenas e regras das demos |
| GameForgeJS.Tools | master | [d047208](https://github.com/Drakopit/GameForgeJS.Tools/commit/d047208) | Testes do runtime, utilitários de assets, auditoria e capturas |

A [auditoria por demo](https://github.com/Drakopit/GameForgeJS.Tools/blob/d047208/docs/demo-editor-audit.pt-BR.md) contém a tabela da publicação e as duas pranchas. Abrir os quatro repositórios irmãos. Os 32 scripts e os 101 arquivos da pasta de testes que saíram da engine estão em `GameForgeJS.Tools/runtime`. As ferramentas de preparação de assets ficam em Tools. A montagem privada de Highland para o Arcanist permanece separada em Demos. Não publicar esses modelos.

**Validação local.** Passaram 735 testes de runtime, 199 de Tools, 922 do Editor e 74 de Demos. A geração de 351 declarações e os contratos do framework passaram. Em Demos, `npm run check` verificou 34 cenas de entrada editáveis e o catálogo. Em Tools, `npm run check:demos` passou nas 35 verificações de integração e na auditoria de fronteiras. Removidos componentes Data vazios de quatro cenas que mudavam ao salvar. `npm run check:projects` conferiu 36 projetos com zero erros e 16 avisos de créditos. Os testes no Edge das sete demos modificadas na segunda rodada passaram em fonte e build. O build web do Editor passou. A última validação desktop com WebView2 permanece pendente pelo limite local de memória.

**Próximo trabalho, em ordem sugerida**

1. Em Tools, rodar `node tests/demo-parity.cjs fighting-2d platform-adventure-2d tactical-rpg-2d`. O teste já navega pelos três menus e aguarda FightingGame2DLevel, AdvancedDemoFirstLevel e TacticalMapLevel. Em Fighting a paisagem está na cena, mas os lutadores não aparecem na imagem da prévia. Verificar carregamento, recorte dos sprites e ordem de desenho. A posição de combate continua ligada ao centro horizontal dos marcadores. Conferir também se o piso visual acompanha a edição da área de colisão.
2. Alinhar recorte da câmera e espaço do HUD em Boss Patterns e Route Atlas antes de comparar pixels. Revisar atores e paredes de Component Adventure, montanhas de Platformer, peças de Puzzle Battle, animações e estados de menu das demais cenas. Online Sandbox ainda foi comparado com a conexão. Para validar o mapa em partida, usar o servidor local de desenvolvimento. Preservar o isolamento entre Editor e scripts dos jogos.
3. No 3D, priorizar Sky Trail e Aether Observatory, depois Toon Adventure, Renderer e Neon. Fixar câmera, relógio e efeitos temporais. As seis amostras com erro zero são evidências de um quadro. Não extrapolar para todas as fases.
4. Ao repetir as medições, atualizar a tabela e as pranchas de Tools a partir dos PNG e JSON em `test-results/parity`. O teste grava os resultados individuais. As pranchas e a tabela não são atualizadas automaticamente.


### Revisão das 34 demos e Pólis • continuidade para Claude

Em GameForgeJS.Tools, executar node scripts/audit-demo-editor.cjs --check-boundaries --json. A varredura agora identifica classes agrupadas, imports externos, IndexedDB, superfícies offscreen diretas e comparações com literais numéricos. As 34 demos passam nas fronteiras verificadas. A lista threshold é uma heurística de revisão, sem cobertura geral de valores de layout, strings, fórmulas ou símbolos indiretos. Revisados 103 arquivos com comparações. Regras repetidas agora compartilham módulos por projeto. O custo do super golpe vem do ataque e o total de selos e fragmentos deriva das coleções.

Pólis usa GameViewport.BindPointer e Input para órbita, deslocamento, zoom e seleção. O mapa usa CanvasRenderTarget. Store com sufixo vazio e modo estrito preserva o slot municipal. IndexedStore preserva polis.mandatos/sessions. A delegação avança pelo Update da experiência e libera a espera ao sair. A cena nacional e a cidade simulada continuam sendo representações diferentes.

GameHost reúne parâmetros de lançamento, idioma, endereço e clipboard. A criação offscreen do comparador está no renderer WebGPU. As sondas das quatro demos foram para Tools/scripts/lib/level-probes.cjs. Em Demos, npm test usa scripts/test-runtime.mjs no processo de testes. Resultado inicial de 73 testes aprovados e 35 verificações de cena no Editor.

Fotos da galeria e miniaturas geradas por node scripts/capture-examples.cjs --native-gpu --both em Tools. Aguardar o primeiro desenho 3D. As primeiras imagens sem conteúdo do Meadow, Neon e Shader Pack foram substituídas. Casa Lume usa mobiliário editável no lugar do glTF licenciado ausente. O registro para eventual restauração está em Tools/scripts/demos/casa-lume-3d/licensed-interior.json.

#### Validação posterior e pontos abertos

- Pólis inicia na cena nacional. A prefeitura abre a cidade dinâmica. Em Tools, `node tests/polis-browser.cjs` passou com rotação, zoom, teclado, mapa, gestão automática, avanço anual, gravação e restauração dos dois slots e descarte. O tamanho de projeção vem da tela da engine.
- No Editor, `Editor3D.ApplyViewportPost` resolve o shader de settings.post após carregamento e limpa o material ao mudar de cena. A câmera de jogo usa o agrupamento configurado na cena. A câmera de edição preserva a seleção individual. O destaque azul adicionava emissão ao material selecionado até na câmera de jogo. Corrigido e coberto em `tests/viewport-parity.test.mjs`. Após a correção, Pólis, Meadow, Casa Lume, Cosmic Lab, Porto Áureo e Material Studio tiveram MAE zero no quadro medido. Isso não valida outros ângulos, fases ou interações.
- Em Tools, ver `docs/demo-editor-audit.pt-BR.md` e as pranchas 2D e 3D. `node tests/demo-parity.cjs <ids>` compara o Editor web e seu Play no Edge, com processos isolados por projeto. WebView2 continua pendente. No Neon o agrupamento reduziu chamadas da prévia de 7.366 para 2.404 contra 3.631 no Play. Medir com a mesma sequência, clima, instante e histórico de efeitos antes de concluir sobre desempenho ou fidelidade. A contagem de desenhos não mede FPS.
- Em Demos, Movement & Collision usa Shape2D e SceneDocument.Item para desenhar o jogador e a primeira moeda em posições editáveis. A moeda volta a nascer aleatoriamente após a coleta. Velocidade, pontos, dimensões e cores vêm da cena. Continuar a substituir marcadores por representações declarativas nas demais cenas 2D. Não executar scripts de projetos no processo do Editor.
- Rode `npm run check:demos` em Tools para a auditoria e a verificação de cenas. Houve 922 testes no Editor, 735 do runtime, 199 de Tools e 74 de Demos aprovados nas execuções de referência. A validação de contratos reportou 16 avisos de créditos. Os assets CC0 de HDR, Mesh, Neon e Meadow agora entram no controle de versão. Incluir os arquivos ao publicar. Os modelos privados do Arcanist permanecem fora do Git.

#### Ajustes 2D validados após a primeira comparação

A descoberta de projetos 2D lê window.backgroundColor do game.config.json. O WorldRenderer usa a cor dentro do mundo. Em Addons, o ator, a cor de descanso e o tempo de pausa estão na cena. Nos dois níveis de Platformer, céu, sol, plataformas, moedas, bandeira e sprite inicial vêm da cena. A animação inicial usa os mesmos frames no Editor e no jogo. A colisão permanece na grade. As montanhas e os textos dinâmicos do HUD ainda diferem. Movement & Collision, Addons e Platformer passaram no teste de navegador em fonte e build. O comparador preserva a proporção dos PNGs 2D e compõe transparência sobre o fundo do Play antes de calcular a diferença.

Na última tentativa desktop, a menor folga entre memória virtual e física foi de 5.151 MiB, abaixo dos 9.216 MiB definidos pelo teste. O aplicativo não foi iniciado nessa tentativa. Esse limite é uma precaução da automação, não um requisito do jogo. O teste web do Neon apresentou variação de iluminação entre rodadas. Não usar o quadro de menor erro como aceite.

#### Segunda rodada 2D • evidência de implementação para Claude

- CanvasShape2D desenha polígonos, cantos arredondados, rotação em radianos, texto central, grade e xadrez. A cena guarda a forma no componente Shape2D. SceneDocument.Item entrega o mesmo canvasShape usado pelo WorldRenderer e pelo jogo. O Editor desenha itens de zIndex negativo antes das linhas de percurso. Não executar código de projeto no processo de autoria.
- Boss Patterns usa a cena para o piso, o aro, a borda, as tochas, os selos e o portão. A distância de ativação usa o centro do portão. O chefe só entra na última sala. Touch Garden compartilha arena, obstáculos, cristais e corpo do jogador. Route Atlas usa o relevo da ilha e os nós com rótulos. Cinematic Crossing lê céu, lua, montanhas, rio, ponte e postes da cena. Component Adventure compartilha o piso quadriculado, os obstáculos e a decoração. Puzzle Battle compartilha o fundo e a grade dos tabuleiros.
- As seis abriram no Editor web e no Play. A revisão visual é separada da validação de contrato. Boss Patterns e Route Atlas usam câmeras adaptativas com área reservada ao HUD. Menus, diálogos, estado de partida e deslocamento do personagem precisam ser considerados na interpretação da comparação.

### Migração dos cinco laboratórios • continuidade para Claude

- Mesh Studio passou a consumir studio.gfscene.json no Play com câmera, luz, materiais GGX, mapas, ambiente HDR e reflexão planar. As 12 peças do anel continuam editáveis. O enxame deriva do Data do hero e só aloca o lote de 4.096 instâncias ao ser selecionado. O benchmark original com shader específico, culling e LOD está separado em GameForgeJS.Demos/scripts/labs. Não comparar tempos do Play com os do benchmark como se fossem o mesmo pipeline. Fonte e build passaram no Edge com troca de modos e pausa.
- HDR Studio usa a cena PBR e a exposição do renderer com ajuste ±1 EV. O traçador GLSL/WGSL continua no laboratório. Cosmic Lab usa o pós-processamento da cena, os quatro astros, inclinação e atividade via LabSubject. Fonte e build de ambos passaram no Edge com o HUD e pausa.
- Arcanist Arena registra os quatro GLBs no manifesto e usa AssetManager. A coreografia em src/animation/ArenaPose.js é compartilhada com a fixture. Play com retrato, magia, pausa e reinício passou em fonte e build no Edge com assets autorizados do Highland. A montagem animada em Play ainda precisa de conferência visual no viewport do Editor.
- WebGPU Compare usa a mesma cena e câmera para o WebGL e o WebGPU opcional. A divisão é uma composição sobre o HUD com OffscreenCanvas. Mesmo em tela WebGPU cheia, WebGL continua desenhando por baixo. Usar o laboratório para tempos isolados. No Edge, 43 chamadas WebGPU por quadro e fallback WebGL sem navigator.gpu confirmados em fonte e build. A fixture independente do Arcanist capturou os dois backends e passou com a tolerância proposta, uma amostra e um aquecimento. Nenhuma medição de desempenho conclusiva.

**Verificação da migração.** No Tools, rodar node tests/labs-browser.cjs. Os dez casos passaram no Edge. Os 199 testes de Tools passaram. Verificações estáticas e contratos passaram nos 36 projetos, com 17 avisos nos contratos. No Demos, npm run check confirmou 34/34 demos editáveis. Os cinco projetos passaram na auditoria sem ocorrências nas seis categorias. Manter LabHUD e LabLevel em scripts/showcase e sincronizar as cópias com node scripts/sync-showcase.mjs. Os benchmarks usam node scripts/labs/serve.mjs <id> na raiz de Demos. A fixture e o gerador de shader da arena também usam scripts/labs. O código do jogo não importa o laboratório.

**Pendente no desktop.** Em Tools, node scripts/labs-desktop.cjs <id> exercita Play, pausa, Stop e repetição. O monitor interrompeu a inicialização do Mesh Studio e do WebGPU Compare com 8.330 e 9.060 MiB disponíveis, abaixo de 9.216 MiB. Os cinco precisam de validação WebView2 e comparação visual do viewport com o Play. O inventário anterior de 129–251 dias-pessoa precede a migração. Não o usar como nova previsão.


### Revisão de paridade e aderência das demos • trabalho local mais recente

**Histórico anterior à migração dos cinco laboratórios.** Passaram 735 testes do runtime, 920 do Editor e 199 de Tools, sem pulos. O gerador conferiu 349 módulos da engine. O catálogo e os contratos de 36 projetos passaram com 20 avisos nos contratos, incluindo créditos a confirmar e a exceção de Mesh Studio. O teste gráfico de Storm Foundry passou nas quatro combinações de fonte ou build e desktop ou móvel emulado. A verificação pública dos tipos da demo passou. Continua pendente a verificação estrita transitiva da engine mencionada abaixo. A versão do Editor testada foi a de desenvolvimento. Nenhuma publicação ou atualização do instalador nesta etapa.

**Material Studio migrado.** A demo passa por BootstrapGame → StudioModule → StudioLevel.BuildFromScene. A malha specimen usa os três PNGs de 1024 px de config/resources.json. O material inicial vem de Material e os acabamentos alternativos e velocidade vêm do componente Data. A rotação e as trocas são temporárias no Play. StudioHUD usa HUDFrame e GameViewport.BindPress. O seletor de imagem local é NativeImagePicker, adaptador de plataforma da engine com cancelamento e liberação de URL. A demo não cria elementos HTML, usa fetch ou agenda quadros. O shader e a luz continuam no backend WebGL.

Em Tools, rodar `node scripts/demos/material-studio-3d/build-maps.mjs --check` para conferir as texturas e `node tests/material-browser.cjs` para testar fonte e pacote. Ambos passaram no Windows. O teste desktop `node scripts/material-desktop.cjs` confirmou as três texturas na prévia. A proteção encerrou a sessão ao cair abaixo de 9.216 MiB disponíveis antes de completar a interação no Play. Repetir com folga de memória. No Edge foram verificadas a troca para pedra, a rotação e a substituição de mapa por arquivo local em ambas as versões. A migração reduz o levantamento para 129–251 dias-pessoa pendentes.

Ler também `GameForgeJS.Tools/docs/demo-editor-audit.pt-BR.md` no repositório irmão. O levantamento cobre as 34 demos, estimativas por projeto, ordem e critérios de aceite. Executar `node scripts/audit-demo-editor.cjs --json` no Tools para localizar as ocorrências. As 34 demos usam BootstrapGame e declaram cenas editáveis. Polis ainda tem ocorrências de DOM e temporizador. O levantamento é estático e não certifica a aparência das 34 cenas.

* **Meadow Ruins** — [evidência de comparação](scene-performance.pt-BR.md#meadow-ruins-no-editor). SceneAssets.prepareLandscape resolve dados, perfil de ambiente, modelos e imagens referenciados antes de construir terreno ou scatter, com até quatro cargas simultâneas por preparação. A câmera livre e a do jogo usam a configuração de render da cena por padrão. Prévia leve é uma opção do Editor. Não introduzir regras por nome de projeto.
* **Execução** — GameViewport concentra foco, preferência de movimento, interação em coordenadas lógicas e bloqueio opcional do menu de contexto. As telas 2D têm Focus e DisplayScale. Store admite sufixo vazio para preservar saves do Platform Adventure. O painel compartilhado e o Tour usam o framework. Level3D.RenderViewport atualiza a projeção e propaga a espera de RenderFrame. Preservar o retorno em OnDrawn. Capturas síncronas são explícitas. Ainda há globais de diagnóstico e opções de URL em demos.
* **Storm Foundry** — o registro anterior de 120 nós foi superado. São 154 nós, dos quais 147 formas, incluindo 34 partes do reator ligadas ao emissor. A cena define formas, arcos, cores e rotação. O jogo usa BootstrapGame, um módulo, Level, HUDFrame, InputHelpPanel e componentes. CanvasShape2D é compartilhado com o Editor. A reflexão usa PlanarReflection2D. A simulação, partículas, interação, HUD e pós-processamento continuam no Play. Validar proporções móveis e mudanças de cena antes de considerar a paridade integral.
* **WebGPU** — Cena → Prévia WebGPU (experimental) cria uma superfície isolada para um quadro do piloto gameforgejs/webgpu. Monuments foi verificada no WebView2, 960 × 540, 43 draws, sem perda do WebGL ou alteração final da proporção da câmera. Somente malhas opacas unlit sem textura e sem instancing. O backend normal do viewport e do Play continua WebGL. O piloto ainda não cobre Meadow ou Neon. O Hub continua com a opção de runtime experimental desabilitada.
* **Testes** — scripts `meadow-desktop.cjs`, `foundry-desktop.cjs`, `webgpu-desktop.cjs` e `neon-desktop.cjs` em Tools/scripts compartilham editor-desktop.cjs. Executar individualmente no Windows com binário debug e porta 1420 disponível. Manter o monitor de memória. Os testes usam perfil temporário e comandos do Editor em modo de desenvolvimento.

### Revisão local após F8 • para Claude

Base publicada em GameForgeJS master `a577d23`, Tools master `15e897b` e Editor main `4674db5`. As alterações abaixo estão no workspace. Ao publicar, regenerar os tipos do Editor após o commit da engine e coordenar as revisões dos quatro repositórios.

* **Play** — [Medições no WebView2 e limites da espera assíncrona](scene-performance.pt-BR.md#play-no-webview2). Preservar o retorno de RenderFrame nos níveis que sobrescrevem OnDrawn. Render continua síncrono para capturas.
* **GFScene** — menu Cena → GFScene / Scene Data Explorer. Inspeção da cena 2D ou 3D atual e de arquivos binários. SceneBinary.ReadColumns seleciona blocos e projeta campos esparsos com índices da cena original. SceneColumns separa eixos de vetores e usa Float64Array para campos numéricos e Uint32Array para índices. A projeção ocorre em memória. O GFSC continua v1–v3. Acesso físico independente por campo ainda exige outro formato e medições.
* **Viewport** — câmera de jogo lê projeção e configurações de render da cena. Validar imagens equivalentes com câmera e tempo fixos antes de declarar paridade. Modelos gerados por scripts e efeitos dinâmicos continuam exigindo verificação. Removido o menu duplicado de configurações.
* **2D** — Storm Foundry passou a editar a cena com 120 nós, incluindo 112 formas estáticas desenhadas por CanvasShape2D no runtime e no Editor. Presets, orçamento e props migraram para a cena. Simulação e efeitos continuam no jogo. Os quatro testes gráficos de fonte e build em desktop e mobile passaram.
* **Shaders** — edição de GLSL autoral no espaço do grafo e expressão multilinha. Preservar o texto original. Ainda faltam portas configuráveis e tradução de trechos GLSL em nós.
* **Organização** — testes e verificações gráficas da engine em GameForgeJS.Tools/runtime. Executar npm run test:runtime em Tools. Os geradores do Neon ficam em Tools/scripts/demos/neon-rain-street-3d. Component.js agora contém só Component. Consumir os demais componentes pelo índice público gameforgejs/core. Imports diretos antigos pelo arquivo interno precisam de ajuste.
* **Separação de módulos** — BinaryReader e BinaryWriter agora têm arquivos próprios. Binary.js mantém os exports existentes. O conversor de gameforge.shadergraph está em GameForgeJsEditor/src/editor/shader/legacy/upgrade-graph.js. Só a normalização de entrada o aciona. Antes de removê-lo, migrar os arquivos .gfshader.json remanescentes e verificar a abertura dos projetos antigos.
* **Validação local** — 735 testes do runtime, 196 do Tools e 919 do Editor passaram nas execuções finais. Em uma execução concorrente, o teste de animação detectou duas coletas de lixo. A suíte isolada passou sem relaxar a asserção. Contratos e declarações verificados para 348 módulos. O teste gráfico abriu shaders de 11 demos, verificou 12 presets e comparou a água com o GLSL de referência em SwiftShader. A diferença média absoluta exibida foi 0,00000.
* **TypeScript** — em Tools, npm run typecheck:foundry:public passou com os tipos gerados. A verificação original npm run typecheck:foundry continua falhando ao incluir fontes da engine, com diagnósticos como drawOrder e colors possivelmente ausentes em SkeletonRenderer2D. Manter essa verificação até corrigir os contratos internos.
* **Próximos passos** — isolar os demais adaptadores antigos com testes de migração e critérios de remoção. Revisar arquivos com várias classes, tipos misturados e constantes sem nome por subsistema. Evitar exceções pelo nome da demo.


**18/12/2026 • Desempenho após F8.** Ver [comparação JSON e GFSC nos seis projetos](scene-performance.pt-BR.md) para resultados, scripts e diagnóstico do Play. Foram 144 aberturas válidas no Edge e 50 amostras por método em cada uma das oito cenas de referência. JSON teve menor mediana para obter o documento completo nas oito cenas. Nas 46 cenas publicadas, o GFSC otimizado economizou 93,7% sem compressão HTTP. Com gzip por arquivo, JSON foi menor nos seis projetos. Manter JSON por padrão. Em Neon, o preset baixo foi medido após falhas no alto. Depois da medição, a engine passou a compartilhar texturas glTF entre instâncias. O [diagnóstico de memória e shaders](scene-performance.pt-BR.md#incidente-no-play-do-neon-rain-street) inclui validação no Edge com a RTX 3060.

**Verificação local da F8 em 17/12/2026.** Suítes completas com 728 testes no runtime, 194 em Tools com GFSC_STRICT e 919 no editor, sem falhas ou testes pulados. Builds v2 e v3 em 2D e 3D aprovados no Edge. Os builds v3 também exercitam WithinBounds, ReadArea e CreateStream. Gerador de declarações conferido com 335 arquivos. Depois do commit da engine, rodar `npm run types` no editor novamente para atualizar a referência Git do IntelliSense. Enquanto a engine tem mudanças locais o teste compara o conteúdo e dispensa o hash do commit.

**F0 • Executada.** Em GameForgeJS.Tools, rodar `node scripts/scene-baseline.cjs --strict` para medir as oito cenas (1.683 nós, sem prefabs externos). Configurar GAMEFORGEJS_ROOT, GAMEFORGEJS_DEMOS_ROOT e HIGHLAND_ROOT para outros checkouts. No GameForgeJsEditor, executar `node --import ./tests/register-runtime.mjs --test tests/scene-neutrality.test.mjs`. Os dois adaptadores preservaram os dados de teste e a remoção intencional. O adaptador 3D já materializa nomes e settings vazios ao salvar. O teste registra essa diferença. A comparação binária começa no JSON salvo. Não há alteração de produção no editor.

**F1 • Implementada.** `src/core/Binary/Binary.js` fornece BinaryReader, BinaryWriter e CRC32 IEEE. `node --test test/binary.test.mjs` no runtime passou com vetor conhecido, limites, UTF-8 inválido, crescimento do buffer, zero negativo e views deslocadas.

**F2 • Implementada.** Diretório em `src/core/Scene/SceneContainer.js`, montagem em `GameForgeJS.Tools/lib/scene-container.cjs`. Testar com `node --test test/scene-container.test.mjs`. A abertura fez duas leituras (cabeçalho e diretório) e só buscou o bloco solicitado. Testados Blob, fonte customizada, orçamento, limites, sobreposição, versão e CRC. Limites iniciais de 65.536 blocos e 256 MiB por arquivo por padrão, configurável via maxBytes. Esse orçamento limita bytes de entrada, não o heap de objetos JS.

**F3 • Implementada e verificada.** Compilador em `GameForgeJS.Tools/lib/scene-compiler.cjs`, CLI em `index.cjs`, leitura pública em `src/core/Scene/SceneBinary.js`. O compilador valida, monta o contêiner e exige equivalência profunda pelo próprio leitor antes de substituir o destino. A saída é determinística para a mesma entrada e ordem de chaves. O runtime preserva scripts como dados e não executa plugins. Tipos gerados em `GameForgeJS/types` e IntelliSense atualizado em `GameForgeJsEditor/src/editor/code/gameforge-types.json`.

### Como usar a entrega F0–F3

No diretório GameForgeJS.Tools, com a engine irmã ou GAMEFORGEJS_ROOT configurada, executar em PowerShell:

```powershell
node index.cjs compile-scene ../HighlandTactics3D/scenes/hearthvale.gfscene.json --dry-run
node index.cjs compile-scene templates/minimal-3d/scenes/first.gfscene.json --out build/first.gfscene.bin
$env:GFSC_STRICT = "1"
node --require ./tests/link-runtime.cjs --test tests/scene-binary.test.cjs
node tests/scene-binary-browser.cjs
node scripts/generate-types.cjs --check
```

O primeiro comando não escreve arquivos. Sem `--out`, a extensão final `.json` vira `.bin` ao lado do original. `--root` resolve entrada e saída. `--engine` seleciona a raiz da engine. Para uso programático, chamar `await compileScene(scene, engine)` do módulo CommonJS do Tools. A saída é um ArrayBuffer.

No jogo, carregar o binário como recurso `data` pelo AssetManager ou fornecer um Blob, ArrayBuffer, view ou fonte com Size e Read. Manter os prefabs externos declarados como recursos JSON. Exemplo para uma etapa assíncrona anterior à construção do nível:

```js
import { SceneBinary, SceneDocument } from "gameforgejs/core";

async function loadScene(assets, key) {
    const file = await SceneBinary.Open(assets.GetData(key), { label: key });
    try {
        return await file.ReadDocument({ prefabs: SceneDocument.LoadedPrefabs(assets) });
    } finally {
        file.Close();
    }
}
```

O resultado pode ser passado a `Level3D.BuildFromScene(document)` ou `SceneSystems2D.Attach(level, document)`. Usar `await file.ReadJSON()` antes de fechar para adaptadores que recebem JSON autoral. O leitor assume o fechamento da fonte personalizada. O build normal continua opt-in e não reescreve o manifesto. Os arquivos binários não incluem modelos, texturas, scripts nem conteúdos externos de prefabs.

### Contrato efetivamente gravado na F3

- Cabeçalho e entradas conforme seção 4. Região, flags, encoding e compressão iguais a zero. O diretório vem após o cabeçalho. Cada registro contém comprimento u32 em bytes seguido de JSON UTF-8. Os dois tipos esparsos prefixam o comprimento com índice u32 do nó, baseado em zero e estritamente crescente.
- Tipo 1 contém um registro de metadados com `root` sem nodes e `columns` com os nomes em ordem de primeira ocorrência. Tipo 2 contém nós autorais sem transform e com o mapa de componentes substituído pela lista ordenada de IDs de coluna. Mapas vazios e campos ausentes permanecem distintos.
- Tipo 3 guarda transformações esparsas. Tipo 4 guarda um bloco esparso por componente com coluna a partir de 1. Os demais tipos usam coluna 0. Valores numéricos usam tokens JSON, inclusive -0. Ainda não há vetores numéricos compactados nem tabela de offsets por registro.
- A API pública abre o diretório de forma seletiva. ReadJSON e ReadDocument reconstroem a cena completa. O caminho via GetData já traz o arquivo inteiro à memória. Para projetar campos, usar Query conforme a seção 4.

### Evidências para o próximo responsável

| Cena | Bytes GFSC brutos | Nós após resolução dos prefabs |
| --- | ---: | ---: |
| hearthvale | 378.990 | 1.160 |
| street | 111.271 | 1.933 |
| meadow | 35.294 | 71 |
| gallery | 24.591 | 71 |
| shrine | 5.526 | 19 |
| first | 8.012 | 30 |
| second | 8.018 | 30 |
| boss | 6.362 | 20 |

As oito referências passaram em comparação profunda, compilação repetida, expansão de prefabs pelo manifesto e comparação de manifestos 3D ou de LevelFromScene em 2D. O teste de navegador publicou projetos temporários minimal-2d e minimal-3d sem os JSONs de cena, serviu só a distribuição, bloqueou origens externas e iniciou ambos no Edge. Em 3D, simulou um plugin de preparação com zlib. Não abriu os seis jogos completos no navegador. A validação de publicação também foi corrigida em `GameForgeJS.Tools/lib/package.cjs` para impedir a importação de scripts exclusivos do build quando o diretório contém #.

### F4 • Consultas seletivas implementadas

O formato GFSC v1 e o compilador permanecem compatíveis. Não é necessário recompilar cenas existentes. [SceneBinary.Query](../src/core/Scene/SceneBinary.js) cria um [SceneQuery](../src/core/Scene/SceneQuery.js) imutável. [SceneRecords](../src/core/Scene/SceneRecords.js) concentra a leitura de metadados, a varredura dos nós e a decodificação dos registros esparsos. A consulta e a reconstrução completa compartilham esse código. Cada execução tem estado próprio.

1. Ler o catálogo. Se faltar um componente obrigatório, retornar imediatamente.
2. Examinar o bloco de nós em ordem autoral. Aplicar filtros locais e de presença. Uma seleção apenas de campos locais emite os resultados sem reter os nós inteiros.
3. Ler os blocos necessários aos predicados restantes. Agrupar condições da mesma coluna e reduzir o conjunto de candidatos entre colunas. Se não houver candidatos, interromper antes da projeção.
4. Ler uma vez cada coluna adicional projetada que tenha candidatos. Verificar CRC do bloco inteiro e pular os registros descartados pelo comprimento, sem interpretar seus valores JSON.

**Medição de leitura de IDs.** Fonte instrumentada em `GameForgeJS.Tools/tests/scene-binary.test.cjs`. A soma abaixo inclui a abertura, os metadados e o bloco de nós para uma execução de `Query().Select("id").ToArray()`. Nenhum bloco de transformação ou conteúdo de componente foi requisitado.

| Cena | Bytes solicitados | Bytes do arquivo |
| --- | ---: | ---: |
| hearthvale | 119.031 | 378.990 |
| street | 51.763 | 111.271 |
| meadow | 7.451 | 35.294 |
| gallery | 9.092 | 24.591 |
| shrine | 2.554 | 5.526 |
| first | 4.738 | 8.012 |
| second | 4.826 | 8.018 |
| boss | 3.769 | 6.362 |

**Como repetir.** Na engine, executar `node --test test/scene-query.test.mjs`. A amostra v1 fixa inclui uma fonte que rejeita acessos proibidos. Os casos cobrem ordem, presença, valores nulos e ausentes, concorrência, integridade e encerramento. No Tools, repetir os comandos de integração da F3 com GFSC_STRICT. O teste compara todas as camadas e todos os componentes das oito cenas com o JSON autoral. O teste de navegador também consulta IDs e dados preparados pelo plugin simulado.

**Limites da F4 em v1/v2.** A unidade de leitura é o bloco. Selecionar um campo de um componente ainda exige ler o bloco daquele componente inteiro. Os campos do nó, incluindo ID e camada, compartilham um bloco. Nessas versões não há cache entre execuções, leitura HTTP por faixa integrada, expansão de prefabs na consulta ou poda espacial. Uma consulta parcial valida os blocos acessados e não certifica o restante do arquivo. Usar ReadJSON para validar a cena inteira. As medições acima não representam tempo de execução, economia de heap ou tráfego de rede.

### F5 • Otimização sem perdas por bloco

**Decisão de publicação.** O padrão de compile-scene permanece GFSC v1 bruto. Passar `--optimize` para permitir GFSC v2. O leitor atual aceita ambos sem alterar SceneBinary.Open, Query, ReadJSON ou ReadDocument. Runtimes antigos precisam de v1. Não é necessário recompilar projetos existentes. Sem redução estrita em nenhum bloco o arquivo permanece v1. Os jogos continuam podendo usar só JSON.

No GameForgeJS.Tools, executar em PowerShell:

```powershell
node index.cjs compile-scene ../HighlandTactics3D/scenes/hearthvale.gfscene.json --optimize --dry-run
node index.cjs compile-scene templates/minimal-3d/scenes/first.gfscene.json --optimize --out build/first.gfscene.bin
node scripts/scene-compression.cjs
node scripts/scene-compression.cjs --json
```

O último comando detalha o custo de cada candidato por bloco. A alternativa programática é `compileScene(scene, engine, { optimize: true, report: block => results.push(block) })`. O callback recebe tipo, coluna, registros, tamanhos dos candidatos disponíveis e vencedor. O compilador valida a reconstrução antes de gravar. Para reverter, omitir a opção e republicar o binário bruto.

**Onde manter.** O Tools cria os candidatos em `lib/scene-codec.cjs`, seleciona-os em `lib/scene-compiler.cjs` e grava o diretório em `lib/scene-container.cjs`. Na engine, [SceneContainer](../src/core/Scene/SceneContainer.js) valida e lê os bytes armazenados. [SceneCodec](../src/core/Scene/SceneCodec.js) reconstrói um bloco no layout v1. SceneRecords e SceneQuery continuam trabalhando sobre registros independentes. Não foram adicionadas dependências ao runtime. O módulo node:zlib é usado no relatório para medir GZIP.

#### Contrato físico v2

Cabeçalho de 24 bytes e entradas de 32 bytes como na F3. O par (encoding, compression) identifica a representação. O compilador compara os bytes finais incluindo índices e dicionários locais. Em empate vence o primeiro candidato da tabela. Não existe dicionário global nem fluxo comprimido entre blocos.

| Par | Candidato | Layout |
| --- | --- | --- |
| (0, 0) | raw | Registros v1 inalterados. Única opção para um bloco vazio. |
| (1, 0) | packed | Em registros esparsos, gravar primeiro a lacuna em relação ao próximo índice esperado, inicialmente zero. Depois, comprimento em bytes e JSON UTF-8. Inteiros em VarInt. |
| (2, 0) | dictionary | Quantidade de valores distintos, até 65.536. Cada entrada é comprimento e JSON UTF-8, em ordem de primeira ocorrência. Seguem contagem de repetições, ID de base zero e lacuna. Omitir a lacuna em blocos densos. Cada repetição representa índices contíguos. |
| (0, 1) | lz | LZ próprio sobre os bytes v1. Tag de 0 a 127 copia tag + 1 literais. Tag de 128 a 255 copia tag − 128 + 3 bytes a partir da distância positiva VarInt que segue a tag. A cópia admite sobreposição e só referencia o bloco atual. |

VarInt usa ULEB128 canônico de até cinco bytes para u32. Nenhuma técnica arredonda números ou elimina campos. O compressor LZ procura até 32 candidatos em uma janela de até 65.535 bytes. A escolha é determinística para a mesma entrada. A versão v2 rejeita pares de codecs não listados e exige tamanho estritamente menor para blocos compactados.

O CRC32 cobre os bytes armazenados e é validado antes da expansão. `maxBytes` limita o arquivo. `maxDecodedBytes` limita a soma dos tamanhos expandidos declarados no diretório, inclusive blocos não consultados, e por padrão herda maxBytes (256 MiB). O decodificador limita cada saída ao tamanho declarado. Esses orçamentos não medem todo o heap JS. Uma consulta descompacta só os blocos solicitados, cada um por inteiro. Em Execute, bytesRead continua contabilizando a representação armazenada e exclui Open.

**Medições.** O [relatório F5](scene-storage-f5-benchmark.pt-BR.md) contém os tamanhos, custos de consulta e tempos das oito cenas. A soma caiu de 578.064 para 94.035 bytes. Consultar os IDs passou de 203.224 para 30.381 bytes com abertura. O JSON com GZIP foi menor em todas as cenas. O custo de descompactação varia por cena.

**Testes para manutenção.** Na engine executar `node --test test/scene-codec.test.mjs test/scene-container.test.mjs test/scene-query.test.mjs`. Manter os vetores independentes e a amostra congelada v1. Em Tools, repetir as verificações F3 com GFSC_STRICT para testar as duas versões, incluindo consultas que proíbem acesso a blocos excluídos, e o teste de navegador com --optimize aplicado pelo próprio script.

### F6 • Particionamento espacial implementado em GFSC v3

**Uso opcional.** Com `--cell-size`, o compilador grava v3. Sem a opção, o comportamento v1/v2 permanece igual. O tamanho da célula é expresso em unidades do mundo. Pode-se combinar particionamento e `--optimize`. Exemplo em GameForgeJS.Tools:

```powershell
node index.cjs compile-scene scenes/hearthvale.gfscene.json --root ../HighlandTactics3D --cell-size 8 --resources config/resources.json --optimize --out build/hearthvale.gfscene.bin
```

A API CommonJS aceita `compileScene(scene, engine, { cellSize: 8, optimize: true, prefabs })`. O mapa prefabs segue SceneDocument.LoadedPrefabs. Na CLI, --resources carrega os arquivos .gfprefab.json declarados em jsons, relativos ao manifesto. O compilador considera os filhos expandidos nos limites da instância e grava apenas o nó autoral. Manter a mesma biblioteca de prefabs na execução e recompilar quando ela mudar.

```js
import { SceneBinary, SceneDocument } from "gameforgejs/core";

const file = await SceneBinary.Open(source);
try {
    const bounds = { min: [0, 0], max: [8, 8] };
    const index = await file.ReadSpatialIndex();
    const { rows, stats } = await file.Query()
        .WithinBounds(bounds)
        .Select("id", "transform")
        .Execute();
    const subset = await file.ReadArea(bounds);
    const document = new SceneDocument(subset, { prefabs });
} finally {
    file.Close();
}
```

- **ReadSpatialIndex** devolve uma cópia do índice, sem buscar blocos de nós, componentes ou transformações. A primeira operação espacial ou leitura v3 mantém o índice em memória até Close. Leituras concorrentes compartilham a promessa. Os dados de cada região continuam sem cache.
- **WithinBounds** recebe dois pares finitos em coordenadas de mundo, XY para 2D e XZ para 3D. A interseção inclui as bordas. Retorna apenas nós autorais com limites espaciais que interceptam a área. Globais e dependências fora da área não entram na projeção. O transform retornado continua local. Outros filtros e seleções funcionam normalmente.
- **ReadArea** devolve JSON autoral validado, incluindo interseções, região global, ancestrais e dependências declaradas transitivas. Referências cíclicas são percorridas uma vez. A ordenação original é restaurada. A operação lê os blocos das regiões proprietárias necessárias, inclusive quando alguns registros nessas regiões são descartados.
- **ReadJSON, ReadDocument e Query sem recorte** continuam incluindo todos os nós autorais, inclusive os globais. ReadDocument expande prefabs como antes. Pedir uma área ou índice de v1 ou v2 dá um erro explícito. Não há varredura integral silenciosa como substituição.

#### Autoria e dependências

O Tools usa WorldMatrix de SceneDocument para transformar os cantos da caixa local, incluindo escala e rotação dos pais. Para nós 2D com size, considera a origem local e o canto oposto. Em 3D considera caixas centradas, primitivas conhecidas e size tridimensional. Um nó pontual sem volume ocupa a origem. Os limites são caixas alinhadas aos eixos no plano, não uma prova de colisão geométrica. Uma instância de prefab usa a união das caixas de seus filhos expandidos.

Propriedades opcionais no próprio nó, independentes de jogo ou plugin:

```json
{
  "spatial": {
    "bounds": { "min": [-2, 0, -1], "max": [2, 3, 1] },
    "dependencies": ["shared-controller"]
  }
}
```

- bounds é local e usa dois números por extremo em 2D ou três em 3D. Usar para modelos ou componentes cujo volume não possa ser inferido. Para objetos móveis incluir o envelope de movimento ou usar `spatial.global: true` até haver migração dinâmica.
- A região 0 inclui globais explícitos, câmeras e luzes tratadas pelo compilador, raízes sem posição nem limites, prefabs não resolvidos e casos sem extensão segura, como modelos externos, terreno, scatter, tilemaps e parallax sem limites declarados. Referências $node em settings promovem os alvos a globais.
- O compilador segue parent, links, referências $node, PropertyBinding com source.node ou target.node e spatial.dependencies. Referências a filhos expandidos apontam para o proprietário autoral. Destinos desconhecidos dessas referências interrompem a compilação. IDs guardados em strings arbitrárias de scripts ou dados do jogo exigem declaração explícita. O Tools não executa scripts nem interpreta regras das demos.

#### Layout e manutenção

- `GameForgeJS.Tools/lib/scene-partition.cjs` calcula limites, proprietários e arestas. O proprietário é a célula da origem de mundo com divisão por piso, inclusive para coordenadas negativas. `lib/scene-compiler.cjs` e `lib/scene-container.cjs` gravam o índice e os grupos de blocos. Continua sendo um arquivo único.
- O bloco de tipo 5 na região 0 contém um registro com root e spatial. O índice traz size, regions, boxes e links. A posição no array regions é o ID de região. Cada entrada guarda cell e indices autorais. A região 0 usa cell nula. Cada caixa é [minA, minB, maxA, maxB] ou null para globais. Cada lista em links começa pelo índice de origem e segue com seus destinos. O cabeçalho e o diretório mantêm os tamanhos v1/v2. A chave única agora é região, tipo e coluna.
- Cada região, inclusive a global, guarda metadados e colunas locais, nós e transformações. Os índices esparsos são locais à região. Os codecs e a validação de CRC da F5 continuam independentes por bloco. O limite permanece em 65.536 blocos por arquivo, portanto células pequenas demais podem inviabilizar a compilação.
- [SceneSpatial](../src/core/Scene/SceneSpatial.js) valida o índice e constrói a grade a partir das caixas. Uma entidade que cobre até 16 células é referenciada em cada uma, com armazenamento único. Caixas maiores passam por uma lista separada para limitar a memória. Consultas enormes podem percorrer as caixas do índice sem buscar dados das regiões descartadas. [SceneRecords](../src/core/Scene/SceneRecords.js) decodifica cada grupo selecionado e traduz os índices para a ordem autoral.

#### Medição nas oito cenas

Em GameForgeJS.Tools, executar `$env:GFSC_STRICT = "1"`, depois `node --require ./tests/link-runtime.cjs --test tests/scene-spatial.test.cjs tests/scene-binary.test.cjs`. A suíte de referência emite uma linha v3 por cena nas colunas abaixo. Testar o navegador separadamente com `node tests/scene-binary-browser.cjs`.

GFSC v3 otimizado com prefabs carregados. Consulta de IDs de [0,0] até [8,8] em 3D e até [512,512] em 2D. A célula tem 8 ou 512 unidades, respectivamente. Regiões exclui a região 0. A primeira consulta inclui Open, diretório e índice. A repetição e ReadArea usam o índice já residente. Os bytes são solicitações à fonte de dados, não medições de tráfego ou tempo de frame.

| Cena | Arquivo B | Regiões | Globais | IDs | Primeira B | Repetida B | Nós ReadArea | ReadArea B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| hearthvale | 80.734 | 24 | 202 | 65 | 22.506 | 2.188 | 267 | 19.286 |
| street | 46.873 | 33 | 288 | 20 | 13.860 | 1.183 | 317 | 22.712 |
| meadow | 11.564 | 1 | 51 | 4 | 1.918 | 235 | 55 | 9.881 |
| gallery | 18.680 | 16 | 4 | 5 | 6.843 | 755 | 9 | 2.778 |
| shrine | 4.262 | 4 | 7 | 8 | 1.920 | 312 | 15 | 1.640 |
| first | 7.242 | 8 | 11 | 3 | 3.530 | 229 | 14 | 1.185 |
| second | 7.931 | 10 | 12 | 2 | 3.873 | 215 | 14 | 1.144 |
| boss | 5.533 | 5 | 9 | 2 | 2.746 | 215 | 11 | 1.432 |

O índice e a fragmentação aumentaram o tamanho frente à v2 nas oito cenas. Em Meadow Ruins a área testada reuniu todos os 55 nós após incluir os globais. Medir outros recortes e fornecer limites para os modelos antes de adotar v3 por padrão. A F6 não altera o conteúdo dos jogos.

### F7 • Residência incremental implementada sobre GFSC v3

`SceneBinary.CreateStream` reutiliza o índice de `SceneSpatial` e lê regiões do mesmo arquivo. O runtime continua sem dependências externas. JSON continua padrão. F7 dispensa mudanças no compilador e no formato. `ReadArea` continua disponível para obter uma cópia independente.

```js
import { SceneBinary } from "gameforgejs/core"
import { SceneStream3D } from "gameforgejs/3d"

// Em um nível já iniciado, com cena e assets disponíveis.
const file = await SceneBinary.Open(source)
const stream = await file.CreateStream({
    adapter: new SceneStream3D(level),
    focus: () => [player.x, player.z],
    radius: 32, preload: 16, hysteresis: 8,
    concurrency: 2, maxBytes: 64 * 1024 * 1024,
    maxPerFrame: 32, frameMs: 4
})

// Opcional antes de iniciar o loop
await stream.Flush([player.x, player.z])

// Na saída definitiva, após o uso
stream.Dispose()
file.Close()
```

- Em 2D, usar `SceneStream2D` de `gameforgejs/2d` com foco XY e opção `create(part, doc, scope)` para objetos do jogo. Sem adaptador, `Get(id)` devolve o nó autoral. Com adaptador, devolve a instância preparada, que pode ainda aguardar ativação.
- Com `focus`, uma entidade do nível chama `Update` e encerra a sessão na saída. Para controle manual, omitir `focus` e chamar `stream.Update([x, z])` uma vez por frame até mesmo com a câmera parada. Tratar erros de leitura na atualização seguinte. `Flush` drena várias etapas fora do loop e retorna `null` se outra atualização assumir o controle. Fechar o arquivo encerra todas as sessões associadas.
- O núcleo prioriza globais, dependências e nós próximos. Pré-carga traz só dados. A histerese adia o descarte. `Consumers(id)` conta raízes e referências diretas. `SetBounds(id, { min, max })` recebe limites de mundo atualizados pelo jogo para um ID espacial conhecido. A região de origem continua dona dos bytes. Passar `null` restaura os limites compilados.
- `stats` expõe ativos, regiões residentes, leituras em curso, bytes, recursos, cargas e cancelamentos. `maxBytes` soma tamanhos decodificados das regiões residentes e reservadas. Pré-carga é opcional e excesso obrigatório gera erro. Índice, heap JS, assets e GPU ficam fora da conta. Pedidos obsoletos recebem abort e respostas tardias são ignoradas. Uma fonte que ignora o sinal ocupa a vaga até terminar. O transporte por intervalos continua a cargo da fonte.
- O limite por frame vale separadamente para preparação e ativação de nós autorais. O tempo é uma meta flexível entre operações síncronas. Um prefab, descarte, decodificação ou código do projeto pode ultrapassá-la. Faltam medições de tempo de frame por plataforma.
- Adaptadores personalizados implementam `Prepare(node, scope)`, `Activate(handle, scope)` e `Suspend(handle, scope)` síncronos. Registrar a limpeza com `scope.Defer(fn)` antes de efeitos externos. `scope.Acquire(key, create, release)` compartilha recursos na sessão até o último consumidor. Falhas desfazem registros parciais e dependentes, inclusive ciclos entre frames.
- Após suspensão e antes da remoção, `capture(handle, scope)` fornece o valor salvo no Map `state` pelo ID autoral. `restore(handle, value, scope)` roda após preparar e antes de ativar. Persistência durável e regras de jogo pertencem ao projeto.
- `SceneStreamLevel` mantém registros de entidades, scripts e grupos de prefab. Os adaptadores integram sistemas básicos, camadas 2D e objetos 3D com física quando disponível. Eventos são locais ao grupo. Integrações próprias, incluindo comunicação entre grupos, podem usar `activate` e `suspend`. Não há conversão automática de todo `BuildFromScene` personalizado. `WebGL3DRenderer.ReleaseSceneItem` libera buffers de geometria e VAOs sem uso na cena. Texturas e programas do renderizador continuam sob sua gestão.

**Regressão em Tools.** `tests/scene-stream.test.cjs` cobre pré-carga, histerese, migração, retorno, compartilhamento, teletransporte, resposta atrasada, limites, falha em ciclo, saída do nível e dez ciclos por dimensão com scripts, áudio, eventos e física 3D. `node tests/scene-binary-browser.cjs` exercita builds isolados v2 e v3 no Edge. Nos dez ciclos v3, os contadores de objetos e entidades voltaram ao início, assim como buffers e VAOs após renderização WebGL 3D.

**Referências reais em modo de dados.** `tests/scene-binary.test.cjs` compara cada seleção com `ReadArea`, sem executar os jogos completos. Raio, pré-carga e histerese zerados. Foco no centro do primeiro limite espacial, deslocamento para [10000000, 10000000] e retorno. Cada coluna mostra nós ativos / regiões / bytes decodificados. O retorno reproduziu a primeira coluna e o foco parado não gerou novas leituras.

| Cena | Início e retorno | Distante |
| --- | ---: | ---: |
| Highland • hearthvale | 204 / 2 / 99968 | 202 / 1 / 83540 |
| Neon Rain Street • street | 310 / 12 / 92191 | 305 / 11 / 88687 |
| Meadow Ruins • meadow | 55 / 2 / 33934 | 53 / 2 / 33934 |
| Shader Pack • gallery | 6 / 2 / 3480 | 4 / 1 / 949 |
| Cinematic Intro • shrine | 13 / 2 / 3623 | 7 / 1 / 1360 |
| Platform Adventure • advanced_first | 12 / 2 / 2941 | 11 / 1 / 2206 |
| Platform Adventure • advanced_second | 13 / 2 / 2924 | 12 / 1 / 2407 |
| Platform Adventure • advanced_boss | 10 / 2 / 2808 | 9 / 1 / 2291 |

Meadow Ruins desativou dois nós e reteve ambas as regiões. Globais e dependências limitam a economia. Avaliar limites e distribuição de conteúdo antes de recomendar streaming.

### F8 • Publicação, inspeção e compilação incremental implementadas

**Continuidade para Claude e Codex.** F0 a F8 entregues no escopo experimental. Preservar JSON por padrão. A opção binária usa o leitor da engine sem dependências de produção adicionais. Não há mudança de versão do formato nesta etapa.

**Uso no Editor.** Em Publish → Output → Scenes, escolher JSON, Binary (GFSC) ou Binary (GFSC spatial, 16 units). A escolha fica em `config/publish.json` na chave `scenes` com valores `json`, `binary` ou `spatial`. O Editor desktop chama Tools para projetos JavaScript com runtime e Tools configurados. O exportador interno do navegador e o fluxo TypeScript continuam em JSON. Um pedido incompatível exibe diagnóstico antes do build. O pacote nativo usa a saída Web. No modo binário, Tools revalida o cache de cenas inclusive quando só foi solicitado um alvo nativo.

**Uso em GameForgeJS.Tools.** A CLI usa opções explícitas. A escolha feita no diálogo é enviada pelo Editor nos argumentos. O primeiro comando preserva o comportamento anterior. O último simula a compilação e valida os dados sem escrever a distribuição.

```sh
node index.cjs build --root <projeto> --out dist
node index.cjs build --root <projeto> --out dist --scenes binary
node index.cjs build --root <projeto> --out dist --scenes binary --cell-size 16
node index.cjs build --root <projeto> --out dist --scenes binary --cell-size 16 --dry-run
```

- `lib/build.cjs` mantém o caminho síncrono JSON. Usar `await build(root, options)` para publicação binária. `lib/scene-publish.cjs` prepara o plano antes da troca de diretório. O relatório separa `compiled` e `reused`. O projeto autoral permanece intacto.
- O escopo são os arquivos locais `.gfscene.json` do grupo `jsons` do manifesto principal de recursos. Na distribuição, apenas essas cenas são substituídas por `.gfscene.bin` com o mesmo nome de recurso. Arquivos fora do manifesto seguem a cópia normal. Caminhos literais em scripts, outras listas e chamadas diretas a `fetch` não são reescritos. Revisar esses consumidores antes de optar pelo binário.
- A otimização escolhe v1 ou v2 conforme os ganhos. Com tamanho de célula explícito usa v3. `AssetManager.LoadJson` reconhece a extensão publicada e reconstrói os dados em `assets.jsons`. O carregamento por manifesto continua integral, inclusive quando adiado até o primeiro uso. Para leitura seletiva, abrir a fonte com `SceneBinary.Open` e usar F6/F7 explicitamente.
- O marcador `.gameforge-build.json` registra origem, destino, dependências e hashes SHA-256. A chave combina bytes autorais, opção espacial, compilador, código de cena e binário da engine e, em v3, prefabs externos alcançáveis inclusive aninhados. A ausência ou alteração do artefato invalida a reutilização. O cache usa a última publicação no mesmo destino. A granularidade é uma cena. Os demais arquivos continuam seguindo o empacotamento normal. Nenhum estado de cache entra nos arquivos autorais.
- O botão **Inspect published scenes** lê os artefatos do último build na pasta selecionada. `SceneBinary.Inspect()` valida o arquivo completo, inclusive checksums, e informa região, coluna, tipo, registros, codec e tamanhos por bloco. O painel mostra bytes físicos, payload armazenado e decodificado e sobrecarga. São custos de armazenamento. Heap, GPU e tempo por frame exigem medições próprias. Erros aparecem por arquivo e, quando identificável, por bloco.

**Scripts de cena na publicação seletiva.** `bindSceneScripts` em `GameForgeJS.Tools/lib/package.cjs` reconhece pela árvore sintática o callback padrão `importScript` nos módulos da raiz e gera imports literais sob demanda apenas para scripts JS e MJS incluídos no pacote. A transformação vale para JSON e binário e mantém as fontes intactas. Outros imports computados continuam sujeitos à validação existente. Há cobertura em `tests/package.test.cjs`.

**Regressões.** `tests/scene-publish.test.cjs` em Tools compara todos os arquivos e o marcador de uma publicação incremental com um build limpo. Cobre simulação, reutilização, prefab aninhado, mudança de cena e de tamanho de célula, reparo de binário danificado, preservação da saída anterior após erro e volta ao JSON. `node tests/scene-binary-browser.cjs` inicia os níveis pelos recursos do manifesto em builds 2D e 3D v2/v3 no Edge. `test/scene-query.test.mjs` no runtime cobre custos e corrupção de bloco. `tests/publish.test.mjs` no Editor cobre opções e diagnóstico.

**Teste de interface.** No Editor, `node scripts/smoke-publish.mjs web --binary` usa Vite, Edge e IPC simulado com Tools real, em projeto temporário. A cena do template 2D foi publicada em v3 com 19 blocos e 2.000 bytes. O inspetor mostrou 1.368 bytes de payload armazenado, 1.697 decodificados e 632 de sobrecarga. O teste cobre o fluxo Web e não gera instaladores nativos.

**Referências.** A simulação espacial com célula 16 compilou sete cenas nas cinco demos. A publicação original de HighlandTactics3D falha na validação prévia de imports. O módulo opcional `gameforgejs/network` importado por `src/net/HighlandCodecs.js` está ausente de `config/gameforgejs.package.json`. Em cópia temporária com `network` declarado, as 39 cenas compilaram em simulação. O repositório original foi preservado. Esses testes não executaram os seis jogos completos.

**Após F8.** Antes de promover o formato, resolver a configuração do pacote do Highland no próprio projeto, medir custos por plataforma e validar o fluxo de cada jogo. Continuam fora desta entrega a publicação binária pelo exportador interno, HTTP Range automático e recompilação por bloco dentro de uma cena.

## 1. Fronteiras de responsabilidade

| Responsável | Entrega | Limite |
| --- | --- | --- |
| GameForgeJS | Leitor, primitivas de escrita reutilizáveis, validação, consultas, cache e integração com os sistemas 2D e 3D | Zero dependências de terceiros. Nenhum módulo Node, serviço remoto obrigatório ou importação do editor, Tools ou demos. |
| GameForgeJS.Tools | Compilador, comando de build, análise de dependências, validação de saída e benchmarks | Dependências de preparação ficam isoladas do pacote publicado. O compilador usa o mesmo contrato binário do leitor. |
| GameForgeJsEditor | Autoria, plugins, inspeção, configurações de publicação e diagnóstico | Pode usar bibliotecas e executáveis externos. Delega a compilação ao mesmo caminho usado pela linha de comando. |
| Jogo ou plugin do projeto | Scripts, regras, componentes, migrações e interfaces particulares | O jogo distribui seu próprio código de gameplay. Plugins de autoria não são exigidos para executar a cena. |
| GameForgeJS.Demos e projetos de referência | Casos de integração e regressão | Dependem da engine. A engine e o editor genérico não dependem deles. |

**Regra de publicação.** Uma ferramenta pode produzir um artefato se o runtime de destino conseguir consumi-lo sozinho. É válido usar zlib no editor para abrir um plugin. Se o plugin gerar dados para o jogo, o build deve convertê-los para um formato suportado ou interromper a exportação com o nome do recurso e a capacidade ausente. Nunca copiar o descompactador do editor para o jogo como solução automática.

**Prova de independência.** Publicar em diretório limpo com apenas runtime, código do jogo e recursos declarados. Inspecionar o grafo de módulos de produção e executar a cena em navegador com o editor encerrado, sem Node no cliente e sem acesso a serviços externos. Testar também leitura de bytes locais com rede bloqueada. Repetir com um projeto sem plugins e outro preparado por plugin. A saída deve funcionar sem carregar o plugin de autoria.

## 2. Componentes personalizados e neutralidade do editor

Separar três operações que têm requisitos diferentes.

1. **Preservar.** Todo valor válido do documento deve sobreviver a abrir, editar outro campo, salvar, compilar e recuperar. Isso inclui chaves desconhecidas em componentes conhecidos, campos de raiz, scripts, referências, objetos aninhados, arrays, valores nulos e ausência de campo.
2. **Descrever.** O inspetor usa schemas da engine ou descritores declarativos fornecidos pelo projeto. Sem descritor, oferece visualização genérica e preserva os valores. Interfaces especializadas ficam em plugins. O compilador não executa scripts do jogo para descobrir tipos.
3. **Executar.** A interpretação de cada componente cabe ao sistema ou script registrado pelo projeto. Um componente de dados pode existir sem executor. Se o projeto declarar um executor obrigatório ausente, o build informa a cena, o nó e o componente afetados.

| Pedido | Destino |
| --- | --- |
| Inspecionar um objeto desconhecido ou filtrar por um caminho de propriedade | Editor e consulta genéricos |
| Editar uma referência de nó declarada no schema | Seletor genérico do editor |
| Interpretar uma célula caminhável, montar uma exposição ou decidir a vitória de uma fase | Jogo ou plugin do projeto |
| Adicionar um componente reutilizável à engine | Proposta própria com contrato independente, documentação e teste sintético |

**Critério de revisão.** A funcionalidade continua correta se mudarem os nomes do projeto, das cenas, camadas, componentes e campos personalizados? Se depende de uma convenção particular, mover a regra para o projeto. Não introduzir condicionais por demo, listas de campos conhecidos de jogos ou dependências de seus assets em produção.

**Teste obrigatório de neutralidade.** Criar uma cena mínima 2D e outra 3D com componente de nome gerado, valores aninhados, campo extra em componente nativo e referências explícitas. Editar apenas a posição pelo editor. Comparar todos os demais valores após salvar e após decodificar. Repetir com nomes diferentes, sem plugin e sem registrar o componente. Verificar também exclusão intencional de um campo para evitar que a preservação restaure dados removidos.

## 3. Pontos de integração existentes

| Código atual | Mudança planejada |
| --- | --- |
| [SceneDocument](../src/core/Scene/SceneDocument.js) | Usar Validate no documento completo. Compilar os nós autorais de data.nodes. Reindex expande prefabs e deve ocorrer uma única vez ao reconstruir a visão de execução. |
| [SceneComponents](../src/core/Scene/SceneComponents.js) | Reutilizar schemas disponíveis. Preservar extensões fora do registro. |
| [AssetManager](../src/core/Assets/AssetManager.js) | Manter o caminho de ArrayBuffer completo para arquivos pequenos. Acrescentar uma origem de bytes para leitura parcial. |
| [Scatter3D](../src/3d/Scatter/Scatter3D.js) | Seguir a convenção little-endian. Manter compatibilidade com arquivos de instâncias já publicados. |
| [Level3D](../src/3d/Level/Level3D.js) | Na primeira entrega, passar o documento reconstruído para BuildFromScene. Mais tarde, separar inicialização global da inclusão e remoção de regiões. |
| [SceneSystems2D](../src/2d/Scene/SceneSystems2D.js) | Testar anexação e descarte em 2D. Manter a opção de entregar JSON recuperado a adaptadores do projeto. |
| [SceneChunks](../src/3d/Render3D/Scene/SceneChunks.js) | Reutilizar a política de distância e histerese onde aplicável. A flag streamed controla desenho. A liberação de memória exige um ciclo de vida próprio. |

No editor, auditar primeiro `src/editor/core/scene-format.js` e os adaptadores de ida e volta. Um exportador que reconstrói apenas campos visíveis pode perder extensões antes de o compilador recebê-las. Criar o teste de preservação antes de alterar esses caminhos.

## 4. Contrato binário inicial

### Arquivo e blocos

O runtime lê regiões de um único arquivo `.gfscene.bin` com diretório embutido. Um catálogo JSON é opcional para diagnóstico. Arquivos `.gfchunk` separados continuam como possibilidade futura.

| Offset em bytes | Tipo | Campo |
| ---: | --- | --- |
| 0 | 4 bytes ASCII | Assinatura GFSC |
| 4 | u16 | Versão do contêiner |
| 6 | u16 | Flags obrigatórias |
| 8 | u32 | Offset do diretório |
| 12 | u32 | Tamanho do diretório em bytes |
| 16 | u32 | Quantidade de entradas |
| 20 | u32 | CRC32 do diretório |

Cabeçalho de 24 bytes, inteiros little-endian. Limitar o protótipo a arquivos menores que 4 GiB. Rejeitar estouro antes de gravar. A versão do documento permanece independente da versão do contêiner.

Cada entrada fixa de 32 bytes contém, em ordem, tipo u16, codificação u8, compressão u8, região u32, coluna u32, offset u32, bytes armazenados u32, bytes decodificados u32, registros u32 e CRC32 u32 dos bytes armazenados. Reservar região 0 para dados globais. Definir IDs e vetores de teste na especificação antes do primeiro arquivo de referência. Usar CRC32 IEEE para detectar corrupção acidental.

O leitor valida assinatura, versão, flags, comprimento do diretório, limites da origem, intervalos sobrepostos, contagens, referências e orçamento de alocação antes de decodificar. Verificar integridade de cada bloco solicitado e limitar a saída durante a descompressão. Erros devem identificar arquivo, bloco e causa. Nunca interpretar bytes como código.

### Representação dos dados

- Começar com metadados, tabela de identidades e ordem autoral, transformações, blocos por componente e campos extras. Um bloco genérico pode guardar valores JSON UTF-8 por registro com offsets. Evitar um único JSON da cena inteira dentro do contêiner.
- Identificar registros por índice local, preservando o ID textual original. Componentes esparsos guardam os índices correspondentes. Usar máscara de presença para distinguir campo ausente de valor nulo ou padrão explícito.
- Preservar os números do documento no perfil sem perdas. Usar Float64 para números gerais e codificar explicitamente zero negativo quando necessário. Não eliminar padrões se o leitor não puder recuperar presença e valor na versão correta do schema.
- Manter referências e sobrescritas de prefabs no documento autoral. Incluir dependências no manifesto de publicação. Para consultas, distinguir visão autoral de visão expandida. Começar pela autoral e rejeitar explicitamente modos ainda indisponíveis.
- Começar com blocos sem compressão. Depois comparar dicionário, RLE, delta e inteiros variáveis com o bloco bruto, incluindo o custo dos índices. Manter a opção menor de forma determinística. Só permitir um codec se o runtime de destino tiver leitor compatível. Quantização exige perfil explícito e tolerância documentada.

### Leitura e consultas

```js
// API disponível desde F4. O jogo pode fornecer uma origem com Size() e Read(offset, length, signal).
const scene = await SceneBinary.Open(source);
try {
    const rows = await scene.Query()
        .Where("layer", "==", layerId)
        .HasComponent(componentName)
        .Select("id", "transform", componentName)
        .ToArray();
    return rows;
} finally {
    scene.Close();
}
```

Cada chamada de Where ou HasComponent adiciona uma condição obrigatória. Select substitui a seleção anterior e é obrigatório antes de executar. ToArray retorna os registros. Execute retorna `{ rows, stats }`. As estatísticas incluem bytesRead, blocksRead, blocks (índices do diretório em ordem de leitura) e recordsDecoded (registros interpretados, incluindo metadados). São valores por execução, excluindo o cabeçalho e o diretório lidos por Open.

```js
const { rows, stats } = await scene.Query({ view: "authored" })
    .Where("layer", "==", "tiles")
    .Where("Data.walkable", "==", true)
    .Select("id", "Data.col", "Data.row", "transform.position.0")
    .Execute();
// A primeira coluna da grade fica em rows[0]?.["Data.col"].
```

- A projeção produz objetos planos com os caminhos solicitados como chaves. Campos ausentes são omitidos. Campos nulos permanecem presentes. A ordem segue os nós autorais. A visão expanded é rejeitada.
- Usar id, name, type, layer, parent, prefab, instance, scripts, size e transform diretamente. Para extensões do nó usar `node.campo`. Para componentes usar `Data.col` ou `components.Data.col`. A segunda forma resolve colisões com nomes reservados. Em strings JS, escrever `"M\\.x.field"` para o campo field de um componente chamado M.x. HasComponent recebe o nome literal.
- Where aceita ==, !=, <, <=, > e >= sem coerção. Igualdade aceita escalares JSON. Comparações de ordem exigem números ou strings do mesmo tipo. Uma propriedade ausente não satisfaz nem mesmo !=. HasComponent verifica a presença da chave, inclusive quando o valor é nulo.

Disponibilizar leitura completa separada para reconstruir o JSON e chamar SceneDocument. Resultados parciais são registros de consulta. Não submetê-los à validação de uma cena inteira com pais ausentes.

Implementar origens em memória e Blob primeiro. Para HTTP, validar a faixa recebida. Se a resposta trouxer o arquivo inteiro, reutilizá-lo uma única vez dentro do orçamento ou emitir diagnóstico e orientar a publicação em chunks. Medir separadamente bytes transferidos, residentes e decodificados.

## 5. Plano de execução

Cada etapa deve poder ser revisada e entregue sem exigir a próxima. O suporte a JSON permanece coberto pela suíte existente.

| Etapa | Responsável principal | Entrega e condição de saída |
| --- | --- | --- |
| F0 • Referência | Tools e editor | Automatizar medições das oito cenas abaixo e testes sintéticos. Registrar eventuais perdas do editor antes da compilação. |
| F1 • Binário | Engine | Implementar BinaryReader, BinaryWriter, UTF-8, acesso limitado a intervalos e CRC32. Comparar com sequências de bytes conhecidas, incluindo leitura de views com offset não nulo e arquivos truncados. |
| F2 • Contêiner | Engine e Tools | Definir IDs, escrever diretório, abrir arquivo e ler blocos independentes. Testar versão futura, limites, checksum inválido e blocos sobrepostos. |
| F3 • Cena completa | Tools e engine | Compilar sem perdas, reconstruir o documento e executar nos caminhos atuais 2D e 3D. Exigir equivalência das oito cenas, saída determinística e publicação isolada. |
| F4 • Seleção | Engine | Separar colunas, aplicar filtros e projeções. Comparar resultados com busca no JSON. Uma origem instrumentada deve falhar se a consulta tocar um bloco proibido. |
| F5 • Otimização | Tools e engine | Medir codificações por bloco, incluir apenas as vantajosas e testar decodificação independente. Publicar relatório comparativo com JSON minificado e GZIP. |
| F6 • Particionamento | Tools | Gerar índice espacial, dependências e região global. Testar coordenadas negativas, hierarquias, prefabs e objetos que atravessam células em XY e XZ. |
| F7 • Residência | Engine 2D e 3D | Implementar carga assíncrona, ativação e descarte incremental. Testar retorno, teletransporte, cancelamento e recursos compartilhados sob orçamento. |
| F8 • Publicação e inspeção | Editor e Tools | Escolher JSON ou binário, inspecionar blocos e custos, identificar falhas e recompilar apenas dependências alteradas. Comparar saída incremental com build limpo. |

**Primeiro corte recomendado, F0 a F3.** Entregar um comando de compilação em Tools, um leitor no pacote core, uma cena sintética por dimensão e um teste no navegador. Não exigir painel novo, streaming, SQL, Parquet ou compressão avançada para validar esse corte. Expor APIs públicas com documentação e tipos conforme o fluxo atual do pacote.

## 6. Residência e streaming

Calcular limites em coordenadas de mundo, em XY para 2D e XZ para 3D. Atribuir cada entidade a uma região proprietária e referenciá-la nas células que intercepta, sem instanciá-la duas vezes. Manter globais, ancestrais e dependências necessárias enquanto houver consumidores. Para dados de projeto, usar referências declaradas. Se faltar informação indispensável para particionar com segurança, manter o conjunto residente ou recusar esse modo com diagnóstico.

1. Selecionar regiões por foco, raio, pré-carga e histerese. Enfileirar por prioridade com limites de concorrência e bytes.
2. Ler, validar e decodificar. Cancelar pedidos obsoletos e descartar resultados atrasados por geração da solicitação.
3. Resolver dependências antes de ativar. Instanciar dentro do orçamento do frame. Em falha, desfazer registros parciais.
4. Ao sair, suspender sistemas, permitir que o jogo capture alterações por ID e remover vínculos de física, áudio, scripts, eventos e renderização. Liberar buffers e recursos compartilhados apenas após o último consumidor.
5. Ao retornar, restaurar o estado pelo contrato do jogo. Testar migração de entidades móveis, sem duplicação de IDs ou eventos.

O runtime administra a residência. A decisão de persistir uma porta aberta, um inimigo derrotado ou outro estado pertence ao projeto.

## 7. Matriz de referências e regressão

Amostra local de 17/12/2026. Revisões de referência da engine `591d3a1`, Demos `5f56130` e HighlandTactics3D `622c3bb`. Contagens sobre os arquivos locais antes de expandir prefabs. Caminhos das demos relativos a `GameForgeJS.Demos/examples/`. Os arquivos ficam em `scenes/` com extensão `.gfscene.json`.

| Projeto e cena | Nós | Verificação de integração |
| --- | ---: | --- |
| Highland Tactics 3D • HighlandTactics3D/scenes/hearthvale | 1.060 | Comparar os 1.047 componentes Data e consultas por camada com o JSON. Conferir grade, materiais e referências sem ensinar regras táticas ao editor. |
| Neon Rain Street • neon-rain-street-3d/street | 398 | Conferir os 362 nós com pai e 80 referências de prefab. Comparar IDs expandidos, matrizes de mundo e vínculos de câmera após recarga. |
| Meadow Ruins • meadow-ruins-3d/meadow | 55 | Conferir dois Terrain, quatro Scatter, vegetação, rio e referências a recursos densos. Uma consulta apenas de IDs não deve buscar texturas ou instâncias. |
| Shader Pack • shader-pack-3d/gallery | 71 | Preservar os 30 componentes Exhibit e os 64 Material. Verificar parâmetros e seleção de exposições pelo código da demo sem registrar Exhibit no editor genérico. |
| Cinematic Intro • cinematic-intro-3d/shrine | 19 | Comparar Path e SequencePlayer, referências e ordem dos eventos em tempos fixos. Reabrir a cena sem duplicar eventos. |
| Platform Adventure • platform-adventure-2d/first, second e boss | 30, 30 e 20 | Passar o documento recuperado ao adaptador src/data/LevelScene.js do jogo. Comparar colisores, parallax, prefabs e transições entre fases em 2D. |

Testes unitários do core usam dados sintéticos próprios. A suíte de integração recebe caminhos configuráveis para os projetos e executa fora do runtime. Se uma referência estiver ausente, registrar como não executada. A validação de lançamento exige as seis referências. Não copiar projetos inteiros para o pacote da engine.

### Linha de base de tamanho

Bytes dos arquivos locais, sem assets externos. Minificação por JSON.stringify após JSON.parse e GZIP padrão de node:zlib no Node 24.11.0, apenas para comparação de build. Os valores não medem desempenho do formato proposto.

| Cena | Original | Minificado | Minificado + GZIP |
| --- | ---: | ---: | ---: |
| hearthvale | 836.888 | 378.774 | 23.927 |
| street | 244.331 | 111.513 | 10.560 |
| meadow | 95.355 | 34.873 | 5.867 |
| gallery | 51.898 | 24.252 | 3.139 |
| shrine | 12.952 | 5.221 | 1.160 |
| first | 14.706 | 7.750 | 1.425 |
| second | 14.591 | 7.758 | 1.393 |
| boss | 11.827 | 6.076 | 1.367 |

## 8. Como decidir se vale publicar em binário

Comparar JSON minificado, JSON com GZIP, binário bruto e binário por blocos, contabilizando diretório, dicionários e chunks. Medir recursos externos separadamente. Adicionar cenas sintéticas determinísticas de 1 mil, 10 mil, 100 mil e 1 milhão de nós, com dados repetitivos e heterogêneos. Registrar limites de memória e falhas sem excluir resultados desfavoráveis.

| Cenário | Métricas e evidência |
| --- | --- |
| Abrir e instanciar tudo | Tempo até primeiro frame utilizável, leitura, decodificação, indexação, instanciação e memória de pico |
| Consultar uma camada ou componente | Igualdade de IDs e valores, bytes lidos, blocos ignorados, latência mediana e p95 |
| Percorrer regiões e retornar | Tempo de frame p95, filas, cancelamentos, memória residente, recursos ativos e registros duplicados |
| Editar e recompilar | Tempo, blocos invalidados e igualdade byte a byte com compilação limpa nas mesmas condições |

Registrar máquina, navegador, versões, configuração, semente e condição de cache. Separar medições frias e aquecidas. Para medições repetidas, usar 10 aquecimentos e 50 amostras quando viável, registrando desvios. Acompanhar ao menos dez ciclos de entrada e saída no teste de residência.

**Decisão de lançamento.** Manter JSON como padrão até demonstrar benefício mensurável no cenário alvo, sem perda semântica ou dependências de produção. Uma cena pequena pode continuar em JSON. Para streaming, exigir leitura seletiva comprovada e estabilização de recursos após os ciclos. Definir orçamentos por plataforma a partir da F0, antes de avaliar as otimizações.

**Reversão.** Preservar os documentos originais, publicar o manifesto somente depois de validar todos os artefatos e manter a opção de reconstruir a distribuição em JSON. Falha de integridade deve ser visível. Não mascarar corrupção abrindo silenciosamente uma versão diferente da cena.
