Unicode true
RequestExecutionLevel user
Name "יחד"
OutFile "Yachad-Team-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\YachadRoom"
SetCompressor zlib
!include "MUI2.nsh"
!define MUI_WELCOMEPAGE_TITLE "יחד · שיחות צוות"
!define MUI_WELCOMEPAGE_TEXT "סגרו את יחד לפני ההתקנה. בפתיחה דרך קיצור הדרך יחד, היישום יבדוק אם פורסם עדכון חתום ב־GitHub ויתקין אותו אוטומטית. הפרופיל והפרויקטים נשמרים. זוהי גרסה עצמאית המבוססת על T3 Code."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Yachad.exe"
!define MUI_FINISHPAGE_RUN_TEXT "פתיחת יחד"
!define MUI_FINISHPAGE_TEXT "פתחו את יחד מקיצור הדרך בשולחן העבודה. בחרו שיחה משותפת וצרו קוד דרך האינטרנט או הצטרפו בקוד YR."
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "Hebrew"
Function .onInit
 IfFileExists "$LOCALAPPDATA\Programs\t3code\T3 Code (Nightly).exe" +3
 MessageBox MB_ICONSTOP "יש להתקין תחילה את גרסת הבסיס של יחד עם T3 Code Nightly."
 Abort
FunctionEnd
Section
 SetOutPath "$INSTDIR\web"
 File /r /x index.html "..\Team-Web\*.*"
 File "..\Team-Web\index.html"
 SetOutPath "$INSTDIR"
 File "Yachad.exe"
 File "version"
 File "LICENSE.txt"
 CreateShortcut "$DESKTOP\יחד.lnk" "$INSTDIR\Yachad.exe"
 CreateShortcut "$SMPROGRAMS\יחד.lnk" "$INSTDIR\Yachad.exe"
SectionEnd
