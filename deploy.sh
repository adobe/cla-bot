#!/bin/sh
echo "pwd: $(pwd)"
rm -rf dist
mkdir dist
ACTION="$1"
if [ -z "${ACTION}" ]
then
    echo "Missing action name as first parameter to script, exiting"
    exit 1
fi
if ! [[ "$ACTION" =~ ^(checker|lookup|setgithubcheck|signwebhook|receiver)$ ]]
then
    echo "Action name must be one of 'checker', 'lookup', 'setgithubcheck', 'signwebhook' or 'receiver', exiting"
    exit 2
fi
ENV="$2"
if [ -z "${ENV}" ]
then
    ENV="stage"
fi

# set up action names based on environment
ACTION_NAME="cla-${ACTION}"
if [[ "$ENV" = "stage" ]]
then
    ACTION_NAME="cla-${ACTION}-stage"
elif [[ "$ENV" = "production" ]]
then
    ACTION_NAME="cla-${ACTION}"
fi
echo "Environment assumed to be ${ENV} and deployed action name will be ${ACTION_NAME}"

WSK="wsk"
if [ -e wsk ]
then
    WSK="./wsk"
fi
echo "wsk binary used is ${WSK}"

# get files for deployed action ready
pushd $ACTION
npm install
popd
cp -r "${ACTION}/${ACTION}.js" "${ACTION}/node_modules" "${ACTION}/package.json" dist/.
# replace having the action load utils from the root of repo dir and instead use
# flat directory structure of the deployed action
sed -i.bak 's/\.\.\/utils\.js/\.\/utils\.js/' "dist/${ACTION}.js"
cp utils.js dist/.
# set the correct action name which may differ based on $ENV
if [[ $ENV = "stage" ]]
then
    echo "Setting action names to -stage in utils.js..."
    sed -i.bak "s/\(cla-[a-z]*\)/\1-stage/" dist/utils.js
fi
rm dist/*.bak

# get the config file and repackage to redeploy.
# `wsk action get --save` writes ${ACTION_NAME}.zip only when the action already
# exists, so the zip's presence is our existence check (one call, not two).
# Existing action -> recover its deployed config.json (secrets live only in the
# deployed action, never in the repo). New action (first-time deploy) -> no zip
# is written, so fall back to a local ${ACTION}/config.json, or an empty config
# for actions that don't read any config (e.g. receiver).
# `wsk action update` below upserts, so no separate `create` step is needed.
rm -f "${ACTION_NAME}.zip"
$WSK action get "${ACTION_NAME}" --save --apihost adobeioruntime.net --auth "${ADOBE_RUNTIME_AUTH}" || true
if [ -e "${ACTION_NAME}.zip" ]
then
    echo "Recovered deployed config.json for ${ACTION_NAME}."
    mkdir previous
    unzip "${ACTION_NAME}.zip" -q -d previous
    cp previous/config.json dist/.
    rm -rf "${ACTION_NAME}.zip" previous/
else
    echo "Action ${ACTION_NAME} does not exist yet; first-time deploy."
    if [ -e "${ACTION}/config.json" ]
    then
        echo "Seeding config.json from ${ACTION}/config.json"
        cp "${ACTION}/config.json" dist/.
    else
        echo "No ${ACTION}/config.json found; seeding empty config.json (fine for actions that don't read config)."
        echo '{}' > dist/config.json
    fi
fi

pushd dist
echo "dist/ content listing:"
ls -al
echo "Zipping dist/..."
zip -q -r "${ACTION}.zip" "${ACTION}.js" utils.js config.json package.json node_modules
popd
echo "Deploying ${ACTION_NAME}..."
if [ -e ~/.wskprops ]
then
    $WSK action update "${ACTION_NAME}" --kind nodejs:18 "dist/${ACTION}.zip" --web true
else
    echo "Setting runtime host and auth properties..."
    $WSK property set --apihost adobeioruntime.net --auth "${ADOBE_RUNTIME_AUTH}"
    $WSK action update "${ACTION_NAME}" --kind nodejs:18 "dist/${ACTION}.zip" --web true --apihost adobeioruntime.net --auth "${ADOBE_RUNTIME_AUTH}"
fi
echo "🌈✅"
