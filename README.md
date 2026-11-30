# 描線路徑工作台

用於設計研究用的曲線與折線、在網頁上試描三分鐘，並匯出兩份紙本 PDF 和一份 Unity JSON。

- [線上工作台](https://lin900212.github.io/action-creativity-draw/)
- [單檔版](描線路徑工作台.html)
- [Unity 匯入與繪製說明](research/unity-integration.md)

目標線長最高為 5,000 mm（500 公分）。可在「進階路徑與交叉點設定」指定交叉點數。各組設定均可收合，窄視窗可使用上方的即時預覽。請依實際線長、最小線距、交叉點數和九宮格比例選定研究用路徑。工作台會保留設定並標出未符合的項目。

固定種子驗收涵蓋 B3 的 1,200 mm 四交叉路徑，以及 4,885 mm 與 5,000 mm 零交叉壓力案例。兩組長版的曲線與折線均走過九區，最小線距超過 12 mm。

## 驗收與發布

用 Node.js 執行 `node research/validate-workbench.cjs` 驗收路徑及匯出。修改網頁版後，請同步更新單檔版。GitHub Pages 從 `main` 分支根目錄發布，Git 版本標籤可對應到各次交付。
