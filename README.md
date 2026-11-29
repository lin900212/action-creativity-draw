# 描線路徑工作台

用於設計研究用的曲線與折線、在網頁上試描三分鐘，並匯出兩份紙本 PDF 和一份 Unity JSON。

- [線上工作台](https://lin900212.github.io/action-creativity-draw/)
- [單檔版](描線路徑工作台.html)
- [Unity 匯入與繪製說明](research/unity-integration.md)

目標線長最高為 5,000 mm（500 公分）。請依預覽顯示的實際線長、最小線距及自交警示選定研究用路徑。5,000 mm 的 B3 測試路徑可匯出，但有自交且線距未達 12 mm。

## 驗收與發布

用 Node.js 執行 `node research/validate-workbench.cjs` 驗收路徑及匯出。修改網頁版後，請同步更新單檔版。GitHub Pages 從 `main` 分支根目錄發布，Git 版本標籤可對應到各次交付。
