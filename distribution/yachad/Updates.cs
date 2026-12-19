using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Text;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;

static class Updates {
 const string Channel="https://raw.githubusercontent.com/avrambitonn-svg/t3code/shared-rooms/distribution/yachad/channel.txt";
 const string Releases="https://github.com/avrambitonn-svg/t3code/releases/download/yachad-";
 static void Download(string url, Stream output, long limit, int timeout) {
   var request=(HttpWebRequest)WebRequest.Create(url);
   request.UserAgent="Yachad-Desktop/1";
   request.Timeout=timeout;request.ReadWriteTimeout=timeout;
   using(var response=request.GetResponse())
   using(var input=response.GetResponseStream()) {
     var buf=new byte[65536]; int n;
     while((n=input.Read(buf,0,buf.Length))>0){
       if((limit-=n)<0)throw new InvalidDataException();
       output.Write(buf,0,n);
     }
   }
 }
 public static string[] Verify(string manifest) {
   var parts=manifest.Trim().Split(' ');
   if(parts.Length!=3||!Regex.IsMatch(parts[0],"^[0-9]{14}$")||!Regex.IsMatch(parts[1],"^[A-F0-9]{64}$"))throw new InvalidDataException();
   using(var rsa=new RSACryptoServiceProvider(new CspParameters(24)))
   using(var stream=typeof(Updates).Assembly.GetManifestResourceStream("public.xml"))
   using(var reader=new StreamReader(stream)) {
     rsa.PersistKeyInCsp=false;
     rsa.FromXmlString(reader.ReadToEnd());
     if(!rsa.VerifyData(Encoding.ASCII.GetBytes(parts[0]+" "+parts[1]),"SHA256",Convert.FromBase64String(parts[2])))throw new InvalidDataException();
   }
   return parts;
 }
 static void Install(string root,string zip,string[] parts){
   using(var sha=SHA256.Create())
   using(var fs=File.OpenRead(zip))
     if(BitConverter.ToString(sha.ComputeHash(fs)).Replace("-","")!=parts[1])throw new InvalidDataException();
   var staged=Path.Combine(root,"stage-"+Guid.NewGuid().ToString("N"));
   var web=Path.Combine(root,"web");
   try{
     ZipFile.ExtractToDirectory(zip,staged);
     var index=Path.Combine(staged,"index.html");
     if(!File.Exists(index)||!Directory.Exists(Path.Combine(staged,"assets")))throw new InvalidDataException();
     foreach(var f in Directory.EnumerateFiles(staged,"*",SearchOption.AllDirectories)){
       if(f==index)continue;
       var target=Path.Combine(web,f.Substring(staged.Length+1));
       Directory.CreateDirectory(Path.GetDirectoryName(target));
       File.Copy(f,target,true);
     }
     var live=Path.Combine(web,"index.html");
     if(File.Exists(live))File.Replace(index,live,null);else File.Move(index,live);
     File.WriteAllText(Path.Combine(root,"version"),parts[0]);
   } finally {if(Directory.Exists(staged)) Directory.Delete(staged,true);}
 }
 public static void Check(string root){
   ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
   bool acquired;
   using(var gate=new Mutex(true,"Local\\YachadUpdateV1",out acquired)){
    if(!acquired)return;
    try{
     string[] parts;
     using(var mem=new MemoryStream()){
       Download(Channel,mem,4096,5000);
       parts=Verify(Encoding.ASCII.GetString(mem.ToArray()));
     }
     var marker=Path.Combine(root,"version");
     if(File.Exists(marker)&&String.CompareOrdinal(parts[0],File.ReadAllText(marker).Trim())<=0)return;
     string zip=Path.Combine(root,Guid.NewGuid().ToString("N")+".zip");
     try{
       using(var file=new FileStream(zip,FileMode.CreateNew))Download(Releases+parts[0]+"/Yachad-Web.zip",file,300000000,60000);
       Install(root,zip,parts);
     }finally{if(File.Exists(zip))File.Delete(zip);}
    }finally{gate.ReleaseMutex();}
   }
 }
}
