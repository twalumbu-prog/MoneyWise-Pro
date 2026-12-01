/**
 * Xcode 27 only builds for iOS 15.0 and later, but a few CocoaPods still declare 9.0 – 12.4 and fail the build
 * ("The iOS Simulator deployment target 'IPHONEOS_DEPLOYMENT_TARGET' is set to 9.0 …"). Prebuild regenerates the
 * Podfile every time, so this raises those pods to the app's own minimum right after react_native_post_install.
 */
const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const MARK = '# [min-ios-target]';
const SNIPPET = `    ${MARK}
    installer.pods_project.targets.each do |t|
      t.build_configurations.each do |c|
        v = c.build_settings['IPHONEOS_DEPLOYMENT_TARGET']
        c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.1' if v && v.to_f < 15.0
      end
    end
`;

module.exports = function withPodsMinIosTarget(config) {
    return withDangerousMod(config, ['ios', async (cfg) => {
        const file = path.join(cfg.modRequest.platformProjectRoot, 'Podfile');
        if (!fs.existsSync(file)) return cfg;
        const podfile = fs.readFileSync(file, 'utf8');
        if (podfile.includes(MARK)) return cfg;
        const patched = podfile.replace(/(react_native_post_install\([\s\S]*?\n\s*\)\n)/, `$1${SNIPPET}`);
        if (patched !== podfile) fs.writeFileSync(file, patched);
        return cfg;
    }]);
};
