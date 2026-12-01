import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams, useHistory, useLocation, Switch, Route, Redirect } from 'react-router-dom'
import { useSelector } from 'react-redux'
import { Divider, Typography } from '@mui/material'
import { Icon } from '../../components/Icon'
import { Body } from '../../components/Body'
import { Notice } from '../../components/Notice'
import { Gutters } from '../../components/Gutters'
import { DataDisplay } from '../../components/DataDisplay'
import { Container } from '../../components/Container'
import { ServiceForm } from '../../components/ServiceForm'
import { LoadingMessage } from '../../components/LoadingMessage'
import { ListItemBack } from '../../components/ListItemBack'
import { ListItemLocation } from '../../components/ListItemLocation'
import { AccordionMenuItem } from '../../components/AccordionMenuItem'
import { ProductServiceHeaderMenu } from '../../components/ProductServiceHeaderMenu'
import { productServiceDetailAttributes } from '../../components/ProductAttributes'
import { DeleteButton } from '../../buttons/DeleteButton'
import { IProductService, productServiceInput, replacementOf } from '../../models/products'
import { dispatch, State } from '../../store'
import { getProductModel } from '../../selectors/products'

const formService = (service: IProductService) =>
  ({
    id: service.id,
    name: service.name,
    typeID: service.type?.id,
    host: service.host ?? undefined,
    port: service.port ?? undefined,
    enabled: service.enabled,
  } as IService)

export const ProductServiceDetailPage: React.FC = () => {
  const { t } = useTranslation()
  const { productId, serviceId } = useParams<{ productId: string; serviceId: string }>()
  const history = useHistory()
  const location = useLocation()
  const productModel = useSelector(getProductModel)
  const products = productModel.all
  const applicationTypes = useSelector((state: State) => state.applicationTypes.all)
  const product = products.find(p => p.id === productId)
  const [error, setError] = useState<string>()
  const [replacing, setReplacing] = useState<IProductService>()
  const [typesLoading, setTypesLoading] = useState(!applicationTypes.length)
  const service =
    product?.services.find(s => s.id === serviceId) || (replacing?.id === serviceId ? replacing : undefined)
  const servicePath = `/products/${productId}/${serviceId}`
  const updating = !!productModel.updating?.includes(serviceId)

  useEffect(() => {
    if (applicationTypes.length) return
    dispatch.applicationTypes.fetchAll().finally(() => setTypesLoading(false))
  }, [])

  useEffect(() => setError(undefined), [location.pathname])

  const handleDelete = async () => {
    if (!product || !service) return
    const success = await dispatch.products.removeService({
      productId: product.id,
      serviceId: service.id,
    })
    if (success) {
      history.push(`/products/${product.id}`)
    }
  }

  if (!product) {
    return (
      <Container gutterBottom>
        <Body center>
          <Icon name="exclamation-triangle" size="xxl" color="warning" />
          <Typography variant="h2" gutterBottom sx={{ marginTop: 2 }}>
            {t('productServiceDetailPage.productNotFound', 'Product not found')}
          </Typography>
        </Body>
      </Container>
    )
  }

  if (!service) {
    const replacement = replacementOf(productModel, serviceId)
    if (replacement)
      return <Redirect to={location.pathname.replace(servicePath, `/products/${productId}/${replacement}`)} />
    return (
      <Container gutterBottom>
        <Body center>
          <Icon name="exclamation-triangle" size="xxl" color="warning" />
          <Typography variant="h2" gutterBottom sx={{ marginTop: 2 }}>
            {t('productServiceDetailPage.serviceNotFound', 'Service not found')}
          </Typography>
          <Typography variant="body2" color="textSecondary" gutterBottom>
            {t('productServiceDetailPage.serviceMayHaveBeenRemoved', 'The service may have been removed.')}
          </Typography>
        </Body>
      </Container>
    )
  }

  // The API withholds the port, with the host, from a caller who can't manage the product: nothing to edit.
  const editable = service.port != null && applicationTypes.some(type => type.id === service.type?.id)

  return (
    <ProductServiceHeaderMenu
      product={product}
      service={service}
      action={
        <DeleteButton
          title={t('productServiceDetailPage.removeService', 'Remove Service')}
          icon="trash"
          disabled={updating}
          onDelete={handleDelete}
          warning={
            <Notice severity="error" fullWidth>
              {t('productServiceDetailPage.removeServiceConfirmPrefix', 'Are you sure you want to remove the service')}{' '}
              <b>{service.name}</b>?{' '}
              {t('productServiceDetailPage.actionCannotBeUndone', 'This action cannot be undone.')}
            </Notice>
          }
        />
      }
    >
      <Switch>
        <Route path="/products/:productId/:serviceId/edit">
          {editable ? (
            <Gutters size="md" bottom={null}>
              <ListItemBack
                title={t('productServiceDetailPage.serviceConfiguration', 'Service configuration')}
                to={servicePath}
              />
              {error && (
                <Notice severity="error" fullWidth gutterBottom>
                  {error}
                </Notice>
              )}
              <ServiceForm
                service={formService(service)}
                compact
                hostPort
                thisDevice={false}
                editable
                disabled={updating}
                onSubmit={async form => {
                  setError(undefined)
                  setReplacing(service)
                  const updated = await dispatch.products.updateService({
                    productId,
                    serviceId,
                    input: productServiceInput(form),
                  })
                  setReplacing(undefined)
                  const { pathname } = history.location
                  if (!updated) {
                    if (pathname === `${servicePath}/edit`)
                      setError(t('productServiceDetailPage.failedToSaveService', 'Failed to save service'))
                    return false
                  }
                  if (pathname === servicePath || pathname === `${servicePath}/edit`)
                    history.replace(pathname.replace(servicePath, `/products/${productId}/${updated.id}`))
                }}
                onCancel={() => history.push(servicePath)}
              />
            </Gutters>
          ) : service.port != null && typesLoading ? (
            <LoadingMessage />
          ) : (
            <Redirect to={servicePath} />
          )}
        </Route>
        <Route>
          <Gutters size="md" bottom={null}>
            <AccordionMenuItem gutters subtitle={t('productServiceDetailPage.service', 'Service')} defaultExpanded>
              {editable && (
                <>
                  <ListItemLocation
                    icon="sliders"
                    title={t('productServiceDetailPage.serviceConfiguration', 'Service configuration')}
                    to={`${servicePath}/edit`}
                    dense
                  >
                    <Icon name="angle-right" inlineLeft fixedWidth />
                  </ListItemLocation>
                  <Divider variant="inset" sx={{ marginTop: 1 }} />
                </>
              )}
              <Gutters top="sm" bottom="sm">
                <DataDisplay
                  product={product}
                  productService={service}
                  attributes={productServiceDetailAttributes}
                  disablePadding
                />
              </Gutters>
            </AccordionMenuItem>
          </Gutters>
        </Route>
      </Switch>
    </ProductServiceHeaderMenu>
  )
}
