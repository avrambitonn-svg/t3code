using System;
using System.IO;
using System.Text;
using System.Diagnostics;
using System.Windows.Forms;
class Together {
 static void Seed(string path,string json) {
   if(!File.Exists(path)) File.WriteAllText(path,json,new UTF8Encoding(false));
 }
 [STAThread] static int Main(string[] args) {
  try {
   var local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
   var root=AppDomain.CurrentDomain.BaseDirectory;
   var ui=Path.GetFullPath(Path.Combine(root,"web"));
   if(!File.Exists(Path.Combine(ui,"index.html"))) throw new Exception("קבצי הממשק חסרים. התקינו מחדש את יחד.");
   bool check=args.Length==1 && args[0]=="--test-config";
   var home=check?Path.Combine(root,"test-profile"):Path.Combine(local,"YachadRoom","profile");
   var state=Path.Combine(home,"userdata");
   Directory.CreateDirectory(state);
   Seed(Path.Combine(state,"desktop-settings.json"),"{\"customFrontend\":{\"directory\":\""+ui.Replace("\\","\\\\")+"\"}}");
   Seed(Path.Combine(state,"client-settings.json"),"{\"language\":\"he\"}");
   if(check)return 0;
   try { Updates.Check(root); } catch(Exception error) { Debug.WriteLine(error.GetType().Name); }
   var exe=Path.Combine(local,@"Programs\t3code\T3 Code (Nightly).exe");
   if(!File.Exists(exe))throw new Exception("לא נמצאה התקנת הבסיס. הפעילו שוב את המתקין של יחד.");
   var info=new ProcessStartInfo(exe){UseShellExecute=false, WorkingDirectory=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)};
   info.EnvironmentVariables["T3CODE_HOME"]=home;
   Process.Start(info);
   return 0;
  } catch(Exception e) { if(args.Length==0) MessageBox.Show(e.Message,"יחד");return 1; }
 }
}
