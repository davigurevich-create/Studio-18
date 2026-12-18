-- Studio 18 — atualiza a história automotiva e a ficha técnica da
-- Lamborghini Temerario (S18-012). Rode no SQL Editor do Supabase.

update products
set
  automotive_history = 'Apresentado em 2024 como sucessor do lendário Huracán, o Lamborghini Temerario inaugurou uma nova era para a fabricante italiana, marcando a transição do tradicional motor V10 aspirado para uma arquitetura híbrida de alto desempenho.

Seu revolucionário motor V8 biturbo de quatro litros, combinado com três motores elétricos, entrega impressionantes 920 cv de potência. Capaz de atingir 10.000 rotações por minuto, o Temerario combina inovação tecnológica, aerodinâmica avançada e o design agressivo característico da Lamborghini.

O Temerario representa um importante capítulo na história da marca, demonstrando que a eletrificação pode conviver com a emoção, a personalidade e a esportividade que consagraram os supercarros de Sant''Agata Bolognese.',
  spec_highlights = array[
    'Motor: V8 biturbo de 4,0 litros e três motores elétricos',
    'Aceleração de 0 a 100 km/h: 2,7 segundos',
    'Velocidade máxima: 343 km/h',
    'Potência combinada: 920 cv (800 cv do V8)'
  ]
where sku = 'S18-012';
