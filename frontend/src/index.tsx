import { faMountainSun } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Extension, ExtensionContext } from 'shared';
import MeitouPage from './pages/MeitouPage.tsx';
import { getExtTranslations } from './translations.ts';

class BzhClemMeitouExtension extends Extension {
  public cardConfigurationPage: React.FC | null = null;
  public cardComponent: React.FC | null = null;
  public cardIcon: React.ReactNode = <FontAwesomeIcon icon={faMountainSun} />;

  public initialize(ctx: ExtensionContext): void {
    ctx.extensionRegistry.permissionIcons.addServerPermissionIcon('meitou', <FontAwesomeIcon icon={faMountainSun} />);

    // Which servers show this page is decided by an Egg Configuration on the Meitou egg (route list),
    // as the docs recommend; no client-side filter here.
    ctx.extensionRegistry.enterRoutes((routes) =>
      routes.addServerRoute({
        name: () => getExtTranslations().t('title', {}),
        icon: faMountainSun,
        path: '/meitou',
        element: MeitouPage,
        permission: 'meitou.read',
      }),
    );
  }
}

export default new BzhClemMeitouExtension();
