import SwiftUI

/// PostScript names of the five static faces registered by UIAppFonts.
enum MazleFont {
    static func regular(_ size: CGFloat) -> Font { .custom("MazleDaily-Regular", size: size) }
    static func semibold(_ size: CGFloat) -> Font { .custom("MazleDaily-SemiBold", size: size) }
    static func bold(_ size: CGFloat) -> Font { .custom("MazleDaily-Bold", size: size) }
    static func extraBold(_ size: CGFloat) -> Font { .custom("MazleDaily-ExtraBold", size: size) }
    static func black(_ size: CGFloat) -> Font { .custom("MazleDaily-Black", size: size) }
}
