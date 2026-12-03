# Segmenta Studio · desktop

App de desktop (Windows e Linux; macOS depois) feito com **Tauri 2**: o build web do Expo (`apps/mobile`) numa janela nativa leve, mais a **IA local baixada sob demanda** (`src-tauri/src/ai.rs`).

```bash
npm install
npm run dev     # precisa do Rust; abre a janela com o Expo em http://localhost:8081
npm run build   # gera os instaladores em src-tauri/target/release/bundle
```

Detalhes: [docs/10 · App de desktop e IA](../../docs/10-desktop-e-ia.md).
