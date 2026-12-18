import UIKit
import XCTest

final class MazleFontTests: XCTestCase {
    @MainActor
    func testAllDailyFacesLoadFromTheAppBundle() throws {
        let files = try XCTUnwrap(Bundle.main.object(forInfoDictionaryKey: "UIAppFonts") as? [String])
        for weight in ["Regular", "SemiBold", "Bold", "ExtraBold", "Black"] {
            let name = "MazleDaily-\(weight)"
            XCTAssertTrue(files.contains("\(name).ttf"))
            XCTAssertNotNil(Bundle.main.url(forResource: name, withExtension: "ttf"))
            let font = try XCTUnwrap(UIFont(name: name, size: 24), name)
            XCTAssertEqual(font.fontName, name)
            XCTAssertEqual(font.familyName, "Mazle Daily")
        }
        XCTAssertNotNil(Bundle.main.url(forResource: "OFL", withExtension: "txt"))
    }
}
