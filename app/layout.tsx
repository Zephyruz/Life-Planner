import "./globals.css";
export const metadata = {title:"Life Planner",description:"个人目标与日程规划"};
export default function RootLayout({children}:{children:React.ReactNode}) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
