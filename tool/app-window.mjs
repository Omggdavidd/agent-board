// The Mac app's own code: one window that shows the page, and the menu. It is built on the person's own Mac, by Apple's
// own tools, so nothing is downloaded. What it starts is app-server.mjs, and that stops when the app does.
export const WINDOW = String.raw`#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <CoreImage/CoreImage.h>

static NSColor *paper(void) { return [NSColor colorWithSRGBRed:0x15/255.0 green:0x14/255.0 blue:0x12/255.0 alpha:1]; }

@interface Board : NSObject <NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler>
@property NSWindow *window;
@property WKWebView *web;
@property NSTask *task;
@property NSPipe *into;
@property NSMutableData *unread;
@property NSURL *page;
@property NSString *phone;
@property BOOL phoneOn;
@property BOOL shut; // the window was closed, and only the phone keeps it going
@property int tries;
@property WKWebView *opening; // plays over the page while that loads
@property BOOL played, seen;
@end

@implementation Board

- (NSMenuItem *)item:(NSString *)title does:(SEL)action key:(NSString *)key { return [[NSMenuItem alloc] initWithTitle:title action:action keyEquivalent:key]; }
- (void)menu:(NSString *)title with:(NSArray<NSMenuItem *> *)items {
  NSMenuItem *top = [NSMenuItem new];
  top.submenu = [[NSMenu alloc] initWithTitle:title];
  for (NSMenuItem *one in items) [top.submenu addItem:one];
  [NSApp.mainMenu addItem:top];
}

- (void)applicationDidFinishLaunching:(NSNotification *)note {
  NSApp.mainMenu = [NSMenu new];
  [self menu:@"Agent Board" with:@[[self item:@"About Agent Board" does:@selector(about:) key:@""], NSMenuItem.separatorItem, [self item:@"Hide Agent Board" does:@selector(hide:) key:@"h"], NSMenuItem.separatorItem, [self item:@"Quit Agent Board" does:@selector(terminate:) key:@"q"]]];
  [self menu:@"Edit" with:@[[self item:@"Undo" does:@selector(undo:) key:@"z"], [self item:@"Cut" does:@selector(cut:) key:@"x"], [self item:@"Copy" does:@selector(copy:) key:@"c"], [self item:@"Paste" does:@selector(paste:) key:@"v"], [self item:@"Select All" does:@selector(selectAll:) key:@"a"]]];
  [self menu:@"View" with:@[[self item:@"All Projects" does:@selector(home:) key:@"1"], [self item:@"Back" does:@selector(back:) key:@"["], [self item:@"Reload" does:@selector(again:) key:@"r"], NSMenuItem.separatorItem, [self item:@"Connect a Phone…" does:@selector(connect:) key:@""]]];
  [self menu:@"Window" with:@[[self item:@"Minimize" does:@selector(performMiniaturize:) key:@"m"], [self item:@"Close" does:@selector(performClose:) key:@"w"]]];

  WKWebViewConfiguration *set = [WKWebViewConfiguration new];
  [set.userContentController addScriptMessageHandler:self name:@"board"];
  self.web = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 1280, 820) configuration:set];
  self.web.navigationDelegate = self;
  self.web.UIDelegate = self;
  self.web.allowsBackForwardNavigationGestures = YES;
  self.web.underPageBackgroundColor = paper();
  self.web.alphaValue = 0;
  self.window = [[NSWindow alloc] initWithContentRect:self.web.frame styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable backing:NSBackingStoreBuffered defer:NO];
  self.window.title = @"Agent Board";
  self.window.titleVisibility = NSWindowTitleHidden;
  self.window.titlebarAppearsTransparent = YES;
  self.window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
  self.window.backgroundColor = paper();
  self.window.releasedWhenClosed = NO;
  self.window.delegate = self;
  self.window.minSize = NSMakeSize(390, 520);
  NSView *all = [[NSView alloc] initWithFrame:self.web.frame];
  self.web.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [all addSubview:self.web];
  self.window.contentView = all;
  [self.window center];
  self.window.frameAutosaveName = @"board";
  [self.window makeKeyAndOrderFront:nil];
  [self open];
  [NSApp activateIgnoringOtherApps:YES];
  [self start];
}

// --- The opening ---

- (void)open {
  NSString *page = [NSString stringWithContentsOfFile:[NSBundle.mainBundle pathForResource:@"opening" ofType:@"html"] encoding:NSUTF8StringEncoding error:nil];
  self.played = !page;
  if (!page) return;
  WKWebViewConfiguration *set = [WKWebViewConfiguration new];
  set.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
  [set.userContentController addScriptMessageHandler:self name:@"opening"];
  self.opening = [[WKWebView alloc] initWithFrame:self.window.contentView.bounds configuration:set];
  self.opening.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  self.opening.underPageBackgroundColor = paper();
  self.opening.navigationDelegate = self;
  self.opening.wantsLayer = YES;
  [self.window.contentView addSubview:self.opening];
  [self.opening loadHTMLString:page baseURL:nil];
  [self.window makeFirstResponder:self.opening];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ self.played = self.seen = YES; [self leave:.15]; }); // whatever goes wrong, the page is there
}
// Once it has played and there is something behind it to see.
- (void)leave:(NSTimeInterval)time {
  WKWebView *opening = self.opening;
  if (!opening || !self.played || !self.seen) return;
  self.opening = nil;
  [self.window makeFirstResponder:self.web];
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext *how) { how.duration = time; opening.animator.alphaValue = 0; } completionHandler:^{
    [opening.configuration.userContentController removeScriptMessageHandlerForName:@"opening"];
    [opening removeFromSuperview];
  }];
}
- (void)about:(id)from {
  NSMutableParagraphStyle *middle = [NSMutableParagraphStyle new];
  middle.alignment = NSTextAlignmentCenter;
  NSAttributedString *maker = [[NSAttributedString alloc] initWithString:@"Design by David Amaefula\n@omggdavidd" attributes:@{ NSFontAttributeName: [NSFont systemFontOfSize:12], NSForegroundColorAttributeName: NSColor.labelColor, NSParagraphStyleAttributeName: middle }];
  [NSApp orderFrontStandardAboutPanelWithOptions:@{ NSAboutPanelOptionCredits: maker }];
}

// --- What it runs ---

- (NSString *)node {
  NSFileManager *files = NSFileManager.defaultManager;
  NSMutableArray<NSString *> *places = [NSMutableArray array];
  NSString *known = [NSBundle.mainBundle objectForInfoDictionaryKey:@"BoardNode"];
  if (known) [places addObject:known];
  [places addObjectsFromArray:@[@"/opt/homebrew/bin/node", @"/usr/local/bin/node"]];
  NSString *nvm = [NSHomeDirectory() stringByAppendingPathComponent:@".nvm/versions/node"];
  NSArray *all = [[files contentsOfDirectoryAtPath:nvm error:nil] sortedArrayUsingComparator:^(NSString *a, NSString *b) { return [b compare:a options:NSNumericSearch]; }];
  if (all.count) [places addObject:[NSString stringWithFormat:@"%@/%@/bin/node", nvm, all.firstObject]];
  for (NSString *one in places) if ([files isExecutableFileAtPath:one]) return one;
  return nil;
}

- (void)start {
  NSString *node = [self node];
  if (!node) return [self say:@"Node.js is missing" more:@"Agent Board needs it to run. Install it from nodejs.org, then press Command R."];
  NSTask *task = [NSTask new];
  NSPipe *into = [NSPipe pipe], *from = [NSPipe pipe];
  NSMutableDictionary *env = [NSProcessInfo.processInfo.environment mutableCopy];
  env[@"PATH"] = [NSBundle.mainBundle objectForInfoDictionaryKey:@"BoardPath"];
  task.executableURL = [NSURL fileURLWithPath:node];
  task.arguments = @[[NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"tool/app-server.mjs"]];
  task.environment = env;
  task.currentDirectoryURL = [NSURL fileURLWithPath:NSHomeDirectory()];
  task.standardInput = into;
  task.standardOutput = from;
  task.standardError = NSFileHandle.fileHandleWithNullDevice;
  self.unread = [NSMutableData data];
  __weak Board *me = self;
  from.fileHandleForReading.readabilityHandler = ^(NSFileHandle *file) {
    NSData *part = file.availableData;
    if (!part.length) { file.readabilityHandler = nil; return; }
    dispatch_async(dispatch_get_main_queue(), ^{ if (me.task == task) [me heard:part]; });
  };
  task.terminationHandler = ^(NSTask *ended) { dispatch_async(dispatch_get_main_queue(), ^{ if (me.task == ended) [me stopped]; }); };
  self.task = task;
  self.into = into;
  if (![task launchAndReturnError:nil]) [self stopped];
}

- (void)stopped {
  self.task = nil;
  self.page = nil;
  self.phoneOn = NO;
  if (self.tries++ < 1) return [self start];
  [self say:@"It stopped" more:@"Press Command R to start it again. Your boards are safe: they are in your projects."];
}

- (void)say:(NSString *)title more:(NSString *)more {
  NSString *page = [NSString stringWithFormat:@"<body style='background:#151412;color:#eeebe6;font:16px/1.5 system-ui;padding:15vh 10vw'><h1 style='font-size:28px'>%@</h1><p>%@</p>", title, more];
  [self.web loadHTMLString:page baseURL:nil];
}

- (void)heard:(NSData *)part {
  [self.unread appendData:part];
  while (YES) {
    NSRange end = [self.unread rangeOfData:[NSData dataWithBytes:"\n" length:1] options:0 range:NSMakeRange(0, self.unread.length)];
    if (end.location == NSNotFound) return;
    NSDictionary *said = [NSJSONSerialization JSONObjectWithData:[self.unread subdataWithRange:NSMakeRange(0, end.location)] options:0 error:nil];
    [self.unread replaceBytesInRange:NSMakeRange(0, NSMaxRange(end)) withBytes:NULL length:0];
    if (![said isKindOfClass:NSDictionary.class]) continue;
    if (said[@"ready"]) { self.page = [NSURL URLWithString:said[@"ready"]]; [self home:nil]; }
    if (said[@"phone"]) [self tell:said[@"phone"]];
  }
}

- (void)send:(NSString *)line {
  if (!self.task.running) return;
  [self.into.fileHandleForWriting writeData:[[line stringByAppendingString:@"\n"] dataUsingEncoding:NSUTF8StringEncoding] error:nil];
}

// --- The phone ---

- (NSString *)picture:(NSString *)text {
  CIFilter *make = [CIFilter filterWithName:@"CIQRCodeGenerator"];
  [make setValue:[text dataUsingEncoding:NSUTF8StringEncoding] forKey:@"inputMessage"];
  [make setValue:@"M" forKey:@"inputCorrectionLevel"];
  CIImage *big = [make.outputImage imageByApplyingTransform:CGAffineTransformMakeScale(10, 10)];
  NSData *png = [[[NSBitmapImageRep alloc] initWithCIImage:big] representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
  return [@"data:image/png;base64," stringByAppendingString:[png base64EncodedStringWithOptions:0]];
}

- (void)tell:(NSDictionary *)how {
  NSMutableDictionary *all = [how mutableCopy];
  self.phoneOn = [how[@"on"] boolValue];
  if (!self.phoneOn && self.shut) return [NSApp terminate:nil]; // the last phone is gone, and so is the window
  NSDictionary *code = [how[@"code"] isKindOfClass:NSDictionary.class] ? how[@"code"] : nil;
  if (code && [how[@"address"] isKindOfClass:NSString.class]) all[@"picture"] = [self picture:[NSString stringWithFormat:@"%@/join#%@", how[@"address"], [code[@"text"] stringByReplacingOccurrencesOfString:@"-" withString:@""]]];
  self.phone = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:all options:0 error:nil] encoding:NSUTF8StringEncoding];
  [self pass];
}
- (void)pass {
  if (!self.phone || !self.page) return;
  [self.web callAsyncJavaScript:@"window.dispatchEvent(new CustomEvent('phone', { detail: JSON.parse(how) }))" arguments:@{ @"how": self.phone } inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}

- (BOOL)ours:(NSString *)host port:(NSInteger)port { return self.page && [host isEqualToString:self.page.host] && port == self.page.port.integerValue; }

// Only our own page can ask for something, and only for these.
- (void)userContentController:(WKUserContentController *)all didReceiveScriptMessage:(WKScriptMessage *)message {
  if ([message.name isEqualToString:@"opening"]) { if (message.webView != self.opening) return; self.played = YES; return [self leave:[message.body isEqual:@"fast"] ? .15 : .3]; }
  WKSecurityOrigin *from = message.frameInfo.securityOrigin;
  if (!message.frameInfo.isMainFrame || ![self ours:from.host port:from.port] || ![message.body isKindOfClass:NSString.class]) return;
  NSString *said = message.body;
  if ([said isEqualToString:@"phone"]) [self pass];
  if ([said rangeOfString:@"^phone(| on| off| hide| remove [0-9a-f]{12})$" options:NSRegularExpressionSearch].location != NSNotFound) [self send:said];
}

// --- Going places ---

- (void)webView:(WKWebView *)web decidePolicyForNavigationAction:(WKNavigationAction *)action decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
  if (web == self.opening) return decide([action.request.URL.scheme isEqualToString:@"about"] ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
  NSURL *to = action.request.URL;
  if ([self ours:to.host port:to.port.integerValue] || [to.scheme isEqualToString:@"about"]) return decide(WKNavigationActionPolicyAllow);
  [self outside:to for:action];
  decide(WKNavigationActionPolicyCancel);
}
- (WKWebView *)webView:(WKWebView *)web createWebViewWithConfiguration:(WKWebViewConfiguration *)set forNavigationAction:(WKNavigationAction *)action windowFeatures:(WKWindowFeatures *)features {
  [self outside:action.request.URL for:action];
  return nil;
}
- (void)outside:(NSURL *)to for:(WKNavigationAction *)action {
  if (action.navigationType == WKNavigationTypeLinkActivated && [@[@"https", @"http"] containsObject:to.scheme]) [NSWorkspace.sharedWorkspace openURL:to];
}
- (void)webView:(WKWebView *)web didFinishNavigation:(WKNavigation *)navigation { [self shown:web]; }
- (void)webView:(WKWebView *)web didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error { [self shown:web]; }
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)web { if (web == self.web) return [self home:nil]; self.played = YES; [self leave:.15]; }
- (void)shown:(WKWebView *)web { if (web != self.web) return; self.web.alphaValue = 1; self.seen = YES; [self leave:.3]; }

- (void)home:(id)from { if (self.page) [self.web loadRequest:[NSURLRequest requestWithURL:self.page]]; }
- (void)back:(id)from { [self.web goBack]; }
- (void)again:(id)from { if (self.task.running) { if (self.page) [self.web reload]; } else { self.tries = 0; [self start]; } }
- (void)connect:(id)from {
  self.shut = NO;
  [self.window makeKeyAndOrderFront:nil];
  if (self.page) [self.web loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@"/#phone" relativeToURL:self.page]]];
}

// Closing the window ends it, unless a phone may still look.
- (void)windowWillClose:(NSNotification *)note { self.shut = YES; [self send:@"phone hide"]; }
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return !self.phoneOn; }
- (BOOL)applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:(BOOL)shown { self.shut = NO; [self.window makeKeyAndOrderFront:nil]; return YES; }
- (BOOL)applicationSupportsSecureRestorableState:(NSApplication *)app { return YES; }
- (void)applicationWillTerminate:(NSNotification *)note {
  NSTask *task = self.task;
  self.task = nil;
  [self.into.fileHandleForWriting closeAndReturnError:nil];
  if (task.running) [task terminate];
}
@end

// The app's picture, drawn from the same squares as the characters on the page.
static void icon(NSString *folder, NSArray<NSString *> *rows) {
  NSColor *(^of)(int) = ^(int hex) { return [NSColor colorWithSRGBRed:(hex >> 16 & 255) / 255.0 green:(hex >> 8 & 255) / 255.0 blue:(hex & 255) / 255.0 alpha:1]; };
  NSDictionary *colors = @{ @"1": of(0xe4e1db), @"2": of(0xd97757), @"3": of(0x93a7bd), @"4": of(0xb79cf5), @"o": paper(), @"e": of(0xf5f2ec), @"w": of(0xe8b04b) };
  for (NSNumber *half in @[@16, @32, @128, @256, @512]) for (int by = 1; by <= 2; by++) {
    int side = half.intValue * by;
    NSBitmapImageRep *image = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL pixelsWide:side pixelsHigh:side bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSCalibratedRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithBitmapImageRep:image];
    CGFloat unit = side / 1024.0;
    NSBezierPath *tile = [NSBezierPath bezierPathWithRoundedRect:NSMakeRect(100 * unit, 100 * unit, 824 * unit, 824 * unit) xRadius:185 * unit yRadius:185 * unit];
    [[[NSGradient alloc] initWithStartingColor:[NSColor colorWithSRGBRed:0.19 green:0.18 blue:0.16 alpha:1] endingColor:paper()] drawInBezierPath:tile angle:-90];
    CGFloat cell = MAX(1, round(42 * unit)), left = round((side - cell * rows.firstObject.length) / 2), top = round((side + cell * rows.count) / 2);
    NSGraphicsContext.currentContext.shouldAntialias = NO;
    for (NSUInteger y = 0; y < rows.count; y++) for (NSUInteger x = 0; x < rows[y].length; x++) {
      NSColor *color = colors[[rows[y] substringWithRange:NSMakeRange(x, 1)]];
      if (color) { [color set]; NSRectFill(NSMakeRect(left + x * cell, top - (y + 1) * cell, cell, cell)); }
    }
    [NSGraphicsContext restoreGraphicsState];
    NSString *name = [NSString stringWithFormat:@"%@/icon_%dx%d%@.png", folder, half.intValue, half.intValue, by == 2 ? @"@2x" : @""];
    [[image representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:name atomically:YES];
  }
}

int main(int count, const char *words[]) {
  @autoreleasepool {
    if (count == 4 && !strcmp(words[1], "--icon")) { icon(@(words[2]), [@(words[3]) componentsSeparatedByString:@","]); return 0; }
    NSApplication *app = NSApplication.sharedApplication;
    // Two of them would each keep a list of phones of their own.
    NSString *me = NSBundle.mainBundle.bundleIdentifier;
    if (me) for (NSRunningApplication *other in [NSRunningApplication runningApplicationsWithBundleIdentifier:me]) if (other.processIdentifier != getpid() && !other.terminated) { [other activateWithOptions:0]; return 0; }
    static Board *board;
    board = [Board new];
    app.delegate = board;
    app.activationPolicy = NSApplicationActivationPolicyRegular;
    [app run];
  }
  return 0;
}
`;
